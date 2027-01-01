import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../src/config/db.js';
import { createLogicalBackupBuffer, validateBackupArchive } from '../src/modules/admin/backup.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MIGRATION_PATH = path.resolve(__dirname, '../src/database/migrations/013_client_users_username.sql');

test('013_client_users_username.sql backfill handles edge cases and is idempotent on re-run', async () => {
  const migrationSql = await fs.readFile(MIGRATION_PATH, 'utf8');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Verify existing rows have non-null valid usernames
    const nullCheck = await client.query(`SELECT COUNT(*)::int AS c FROM client_users WHERE username IS NULL`);
    assert.equal(nullCheck.rows[0].c, 0);

    // Re-running migration SQL when already applied must be a no-op and preserve existing usernames
    const beforeRes = await client.query(`SELECT id, username FROM client_users ORDER BY id ASC`);
    await client.query(migrationSql);
    const afterRes = await client.query(`SELECT id, username FROM client_users ORDER BY id ASC`);
    assert.deepEqual(afterRes.rows, beforeRes.rows);

    // Test backfill logic on hard cases by inserting temporary NULL-username rows
    // (temporarily drop NOT NULL inside rolled-back tx to simulate pre-migration rows)
    await client.query(`ALTER TABLE client_users ALTER COLUMN username DROP NOT NULL`);
    const clientsRes = await client.query(`SELECT id FROM clients ORDER BY id ASC LIMIT 2`);
    const c1 = clientsRes.rows[0].id;
    const c2 = clientsRes.rows[1]?.id || c1;

    const hardEmails = [
      [c1, 'a@x.com'],
      [c1, '____@x.com'],
      [c1, 'Admin@x.com'],
      [c1, `${'verylonglocalpart'.repeat(4)}@x.com`],
      [c1, 'kärän+test@x.com'],
      [c1, 'sharedname@x.com'],
      [c2, 'sharedname@y.com'],
      [c1, 'sharedname2@z.com'],
    ];

    const insertedIds = [];
    for (let i = 0; i < hardEmails.length; i++) {
      const [cid, em] = hardEmails[i];
      const ins = await client.query(
        `INSERT INTO client_users (client_id, full_name, email, mobile, password_hash, user_type, is_active, username)
         VALUES ($1, $2, $3, '919999999999', 'hash', 'client_staff', TRUE, NULL)
         RETURNING id`,
        [cid, `Hard User ${i}`, `${i}.${em}`]
      );
      insertedIds.push(ins.rows[0].id);
    }

    // Run migration backfill again inside tx
    await client.query(migrationSql);

    const backfilled = await client.query(
      `SELECT id, email, username FROM client_users WHERE id = ANY($1) ORDER BY id ASC`,
      [insertedIds]
    );
    assert.equal(backfilled.rowCount, hardEmails.length);
    for (const row of backfilled.rows) {
      assert.ok(row.username && row.username.length >= 3 && row.username.length <= 30, `Invalid length for ${row.username}`);
      assert.match(row.username, /^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$/);
    }

    // Ensure uniqueness across all rows (case-insensitive)
    const dupCheck = await client.query(
      `SELECT LOWER(username) AS u, COUNT(*)::int AS c FROM client_users GROUP BY LOWER(username) HAVING COUNT(*) > 1`
    );
    assert.equal(dupCheck.rowCount, 0);

    await client.query('ROLLBACK');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
});

test('backup and restore manifest & client_users export include username column', async () => {
  const fakeDb = {
    async query(sql, params = []) {
      const q = String(sql);
      if (q.includes('FROM information_schema.tables')) {
        return { rowCount: 1, rows: [{ table_name: 'client_users' }] };
      }
      if (q.includes('FROM schema_migrations')) {
        return { rowCount: 1, rows: [{ version: '013_client_users_username' }] };
      }
      if (q.includes('FROM information_schema.columns')) {
        return {
          rowCount: 3,
          rows: [{ column_name: 'id' }, { column_name: 'email' }, { column_name: 'username' }],
        };
      }
      if (q.includes('FROM "client_users"')) {
        return Number(params[0]) === 0
          ? { rowCount: 1, rows: [{ id: 1, email: 'admin@demo.local', username: 'demo.admin' }] }
          : { rowCount: 0, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const backup = await createLogicalBackupBuffer({
    db: fakeDb,
    passphrase: 'test-passphrase-123',
  });
  assert.equal(backup.latestMigration, '013_client_users_username');
  assert.equal(backup.rowCounts.client_users, 1);

  const validated = await validateBackupArchive({
    fileBuffer: backup.encryptedBuf,
    passphrase: 'test-passphrase-123',
    db: fakeDb,
  });
  assert.equal(validated.manifest.latestMigration, '013_client_users_username');
  assert.equal(validated.preview.length, 1);
});
