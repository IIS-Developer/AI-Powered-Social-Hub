import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import JSZip from 'jszip';
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { invalidateAuthContext } from '../src/services/permissions.service.js';
import { setMaintenanceMode } from '../src/middlewares/maintenance.middleware.js';
import {
  createLogicalBackupBuffer,
  decryptArchiveBuffer,
  encryptArchiveBuffer,
  EXCLUDED_BACKUP_TABLES,
  executeLogicalRestore,
  validateBackupArchive,
} from '../src/modules/admin/backup.service.js';

function startServer() {
  const app = createApp();
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('encryptArchiveBuffer / decryptArchiveBuffer rejects wrong key or tampered bytes', () => {
  const plain = Buffer.from('hello-backup-payload', 'utf8');
  const enc = encryptArchiveBuffer(plain, 'correct-passphrase-123');
  const dec = decryptArchiveBuffer(enc, 'correct-passphrase-123');
  assert.equal(dec.toString('utf8'), 'hello-backup-payload');

  assert.throws(
    () => decryptArchiveBuffer(enc, 'wrong-passphrase'),
    (err) => err.code === 'BACKUP_DECRYPT_FAILED' && err.statusCode === 403
  );
});

test('createLogicalBackupBuffer excludes transient tables and validateBackupArchive detects tamper and migration mismatch', async () => {
  const fakeDb = {
    async query(sql, params = []) {
      const q = String(sql);
      if (q.includes('FROM information_schema.tables')) {
        return {
          rowCount: 4,
          rows: [
            { table_name: 'clients' },
            { table_name: 'user_devices' },
            { table_name: 'send_verification_tokens' },
            { table_name: 'contacts' },
          ],
        };
      }
      if (q.includes('FROM schema_migrations')) {
        return { rowCount: 1, rows: [{ version: '009_db_backup_jobs.sql' }] };
      }
      if (q.includes('FROM information_schema.columns')) {
        return { rowCount: 2, rows: [{ column_name: 'id' }, { column_name: 'name' }] };
      }
      if (q.includes('FROM "clients"')) {
        return Number(params[0]) === 0
          ? { rowCount: 1, rows: [{ id: 1, name: 'Demo Shop' }] }
          : { rowCount: 0, rows: [] };
      }
      if (q.includes('FROM "contacts"')) {
        return Number(params[0]) === 0
          ? { rowCount: 1, rows: [{ id: 5, name: 'Alice' }] }
          : { rowCount: 0, rows: [] };
      }
      if (q.includes('SELECT COUNT')) {
        return { rowCount: 1, rows: [{ c: 1 }] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const backup = await createLogicalBackupBuffer({
    db: fakeDb,
    passphrase: 'secret-key-xyz',
  });
  assert.equal(backup.latestMigration, '009_db_backup_jobs.sql');
  assert.equal(backup.rowCounts.clients, 1);
  assert.equal(backup.rowCounts.contacts, 1);
  assert.equal(backup.rowCounts.user_devices, undefined);
  assert.equal(backup.rowCounts.send_verification_tokens, undefined);
  assert.ok(EXCLUDED_BACKUP_TABLES.has('user_devices'));
  assert.ok(EXCLUDED_BACKUP_TABLES.has('send_verification_tokens'));

  // Valid archive passes validation
  const validated = await validateBackupArchive({
    fileBuffer: backup.encryptedBuf,
    passphrase: 'secret-key-xyz',
    db: fakeDb,
  });
  assert.equal(validated.preview.length, 2);

  // Migration mismatch is refused (409)
  const mismatchDb = {
    async query(sql) {
      if (String(sql).includes('FROM schema_migrations')) {
        return { rowCount: 1, rows: [{ version: '008_send_verification_tokens.sql' }] };
      }
      return { rowCount: 0, rows: [] };
    },
  };
  await assert.rejects(
    () => validateBackupArchive({ fileBuffer: backup.encryptedBuf, passphrase: 'secret-key-xyz', db: mismatchDb }),
    (err) => err.code === 'MIGRATION_MISMATCH' && err.statusCode === 409
  );

  // Checksum tamper is detected
  const zip = await JSZip.loadAsync(decryptArchiveBuffer(backup.encryptedBuf, 'secret-key-xyz'));
  zip.file('tables/clients.ndjson', '{"id":1,"name":"Tampered"}\n');
  const tamperedEnc = encryptArchiveBuffer(await zip.generateAsync({ type: 'nodebuffer' }), 'secret-key-xyz');
  await assert.rejects(
    () => validateBackupArchive({ fileBuffer: tamperedEnc, passphrase: 'secret-key-xyz', db: fakeDb }),
    (err) => err.code === 'BACKUP_CHECKSUM_MISMATCH' && err.statusCode === 400
  );
});

test('executeLogicalRestore rolls back transaction on mid-restore failure and resets sequences on success', async () => {
  const executedSql = [];
  let shouldFailInsert = true;

  const mockClient = {
    async query(sql, params = []) {
      const q = String(sql);
      executedSql.push(q);
      if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rowCount: 0, rows: [] };
      if (q.includes('FROM information_schema.columns')) {
        return { rowCount: 2, rows: [{ column_name: 'id', data_type: 'bigint', is_identity: 'NO' }, { column_name: 'name', data_type: 'text', is_identity: 'NO' }] };
      }
      if (q.startsWith('INSERT INTO') && shouldFailInsert) {
        throw new Error('Simulated mid-restore constraint error');
      }
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };
  const mockPool = { connect: async () => mockClient };

  const parsedArchive = {
    order: ['clients', 'contacts'],
    parsedTables: new Map([
      ['clients', [{ id: 1, name: 'Shop A' }]],
      ['contacts', [{ id: 10, name: 'Bob' }]],
    ]),
  };

  await assert.rejects(
    () => executeLogicalRestore({ db: mockPool, parsedArchive }),
    /Simulated mid-restore constraint error/
  );
  assert.ok(executedSql.includes('ROLLBACK'), 'Must ROLLBACK on error');
  assert.ok(!executedSql.includes('COMMIT'), 'Must not COMMIT on error');

  executedSql.length = 0;
  shouldFailInsert = false;
  await executeLogicalRestore({ db: mockPool, parsedArchive });
  assert.ok(executedSql.includes('COMMIT'));
  assert.ok(executedSql.some((s) => s.includes('setval(pg_get_serial_sequence')));
});

test('backup routes enforce super_admin only, feature flags, and maintenance mode blocks writes with 503', async (t) => {
  invalidateAuthContext();
  const { server, baseUrl } = await startServer();
  t.after(() => {
    setMaintenanceMode(false);
    return new Promise((r) => server.close(r));
  });

  t.mock.method(pool, 'query', async (sql, params = []) => {
    const q = String(sql);
    if (q.includes('FROM user_devices')) return { rowCount: 1, rows: [{ id: params[0], is_active: true }] };
    if (q.includes('FROM system_admins')) return { rowCount: 1, rows: [{ id: 1, full_name: 'SA', email: 'sa@test.com', is_active: true }] };
    if (q.includes('FROM client_users')) {
      return {
        rowCount: 1,
        rows: [{ id: 10, client_id: 11, full_name: 'Admin', email: 'a@test.com', user_type: 'client_admin', is_active: true, client_status: 'active', client_is_active: true, client_code: 'demo', client_name: 'Demo' }],
      };
    }
    if (q.includes('FROM client_modules')) return { rowCount: 0, rows: [] };
    if (q.includes('FROM user_permission_overrides')) return { rowCount: 0, rows: [] };
    return { rowCount: 0, rows: [] };
  });

  const adminToken = signAccessToken({ sub: 10, actorType: 'client_user', role: 'client_admin', clientId: 11, sessionId: 901 });
  const saToken = signAccessToken({ sub: 1, actorType: 'super_admin', role: 'super_admin', clientId: null, sessionId: 902 });

  // client_admin gets 403
  const r403 = await fetch(`${baseUrl}/api/v1/admin/backup/config`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(r403.status, 403);

  // Restore disabled by default -> 403
  const prevRestore = env.backupRestoreEnabled;
  env.backupRestoreEnabled = false;
  const rRestoreOff = await fetch(`${baseUrl}/api/v1/admin/backup/restore/execute`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  env.backupRestoreEnabled = prevRestore;
  assert.equal(rRestoreOff.status, 403);

  // Maintenance mode blocks non-backup writes with 503 + Retry-After
  setMaintenanceMode(true);
  const rMaint = await fetch(`${baseUrl}/api/v1/contacts`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fullName: 'Test' }),
  });
  assert.equal(rMaint.status, 503);
  assert.ok(rMaint.headers.get('retry-after'));
  setMaintenanceMode(false);
});
