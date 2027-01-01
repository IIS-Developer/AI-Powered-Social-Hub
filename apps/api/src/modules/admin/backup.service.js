import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { env } from '../../config/env.js';
import { pool } from '../../config/db.js';
import { AppError } from '../../utils/appError.js';

const MAGIC = Buffer.from('SHBKUP01', 'ascii'); // 8 bytes
const BATCH_SIZE = 500;

export const EXCLUDED_BACKUP_TABLES = new Set([
  'user_devices',
  'send_verification_tokens',
  'password_reset_tokens',
  'password_reset_otps',
  'schema_migrations',
  'db_backup_jobs',
]);

// Forward topological dependency order (parents before children)
export const BACKUP_TABLES_ORDER = [
  'system_admins',
  'clients',
  'roles',
  'permissions',
  'system_settings',
  'app_releases',
  'client_limits',
  'subscriptions',
  'client_modules',
  'role_permissions',
  'release_targets',
  'client_users',
  'user_roles',
  'user_permission_overrides',
  'user_release_views',
  'custom_fields',
  'custom_field_options',
  'custom_field_versions',
  'client_form_configurations',
  'contacts',
  'contact_groups',
  'contact_group_members',
  'import_jobs',
  'import_job_errors',
  'import_mappings',
  'contact_custom_history',
  'whatsapp_accounts',
  'whatsapp_sessions',
  'whatsapp_account_users',
  'message_templates',
  'campaigns',
  'campaign_recipients',
  'messages',
  'message_status_history',
  'whatsapp_webhooks',
  'sending_queue',
  'opt_out_records',
  'pdf_templates',
  'pdf_template_versions',
  'pdf_field_mappings',
  'pdf_template_assets',
  'pdf_generation_jobs',
  'generated_documents',
  'document_delivery',
  'file_storage',
  'audit_logs',
  'notifications',
  'background_jobs',
  'api_logs',
  'client_error_logs',
  'error_logs',
];

function deriveKey(secretOrPassphrase) {
  const raw = String(secretOrPassphrase || env.backupEncryptionKey || '').trim();
  if (!raw) {
    throw new AppError('Backup encryption key or passphrase is required.', {
      statusCode: 400,
      code: 'BACKUP_KEY_REQUIRED',
    });
  }
  return crypto.scryptSync(raw, 'social-hub-backup-v1', 32);
}

export function encryptArchiveBuffer(plainBuf, secretOrPassphrase) {
  const key = deriveKey(secretOrPassphrase);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, iv, tag, ciphertext]);
}

export function decryptArchiveBuffer(encBuf, secretOrPassphrase) {
  if (!Buffer.isBuffer(encBuf) || encBuf.length < MAGIC.length + 12 + 16) {
    throw new AppError('Invalid or corrupted backup file.', {
      statusCode: 400,
      code: 'BACKUP_INVALID_FILE',
    });
  }
  if (!encBuf.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new AppError('Unsupported backup file format.', {
      statusCode: 400,
      code: 'BACKUP_INVALID_FILE',
    });
  }
  const key = deriveKey(secretOrPassphrase);
  const iv = encBuf.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = encBuf.subarray(MAGIC.length + 12, MAGIC.length + 28);
  const ciphertext = encBuf.subarray(MAGIC.length + 28);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new AppError('Failed to decrypt backup. Check your encryption key or passphrase.', {
      statusCode: 403,
      code: 'BACKUP_DECRYPT_FAILED',
    });
  }
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function maskDatabaseName() {
  try {
    const u = new URL(env.databaseUrl);
    const db = (u.pathname || '').replace(/^\//, '');
    return db ? `${db.slice(0, 2)}***${db.slice(-1)}` : 'postgres';
  } catch {
    return 'postgres';
  }
}

export async function getLatestMigration(db = pool) {
  const res = await db.query(
    `SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1`
  );
  return res.rows[0]?.version || '000';
}

function safeIdent(name) {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
    throw new Error(`Unsafe SQL identifier: ${name}`);
  }
  return `"${name}"`;
}

export async function createLogicalBackupBuffer({
  db = pool,
  passphrase = '',
  maxMb = env.backupMaxMb,
  onProgress = () => {},
} = {}) {
  const tablesRes = await db.query(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
  );
  const existingSet = new Set(tablesRes.rows.map((r) => r.table_name));
  const tablesToDump = BACKUP_TABLES_ORDER.filter((t) => existingSet.has(t) && !EXCLUDED_BACKUP_TABLES.has(t));

  const latestMigration = await getLatestMigration(db);
  const zip = new JSZip();
  const manifestTables = [];
  const rowCounts = {};

  for (let i = 0; i < tablesToDump.length; i += 1) {
    const table = tablesToDump[i];
    const colRes = await db.query(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1
       ORDER BY ordinal_position ASC`,
      [table]
    );
    const cols = colRes.rows.map((c) => c.column_name);
    const hasId = cols.includes('id');

    const lines = [];
    let count = 0;
    if (hasId) {
      let lastId = 0;
      for (;;) {
        const batch = await db.query(
          `SELECT * FROM ${safeIdent(table)} WHERE id > $1 ORDER BY id ASC LIMIT $2`,
          [lastId, BATCH_SIZE]
        );
        if (batch.rowCount === 0) break;
        for (const row of batch.rows) {
          lines.push(JSON.stringify(row));
          count += 1;
        }
        lastId = Number(batch.rows[batch.rows.length - 1].id);
        if (batch.rowCount < BATCH_SIZE) break;
      }
    } else {
      const full = await db.query(`SELECT * FROM ${safeIdent(table)}`);
      for (const row of full.rows) {
        lines.push(JSON.stringify(row));
        count += 1;
      }
    }

    const ndjson = lines.join('\n');
    const ndjsonBuf = Buffer.from(ndjson, 'utf8');
    zip.file(`tables/${table}.ndjson`, ndjsonBuf);
    manifestTables.push({
      name: table,
      rowCount: count,
      sha256: sha256Hex(ndjsonBuf),
    });
    rowCounts[table] = count;

    const pct = Math.min(85, Math.round(((i + 1) / Math.max(tablesToDump.length, 1)) * 85));
    onProgress(pct, `Exported ${table} (${count} rows)`);
  }

  const manifest = {
    formatVersion: 1,
    appVersion: '1.0.0',
    latestMigration,
    createdAt: new Date().toISOString(),
    databaseNameMasked: maskDatabaseName(),
    order: tablesToDump,
    tables: manifestTables,
  };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));

  onProgress(90, 'Compressing and encrypting backup archive...');
  const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const encryptedBuf = encryptArchiveBuffer(zipBuf, passphrase);

  const maxBytes = Number(maxMb || 100) * 1024 * 1024;
  if (encryptedBuf.length > maxBytes) {
    throw new AppError(`Backup size (${Math.round(encryptedBuf.length / 1048576)} MB) exceeds BACKUP_MAX_MB (${maxMb} MB).`, {
      statusCode: 413,
      code: 'BACKUP_TOO_LARGE',
    });
  }

  const checksum = sha256Hex(encryptedBuf);
  onProgress(100, 'Backup ready');
  return {
    encryptedBuf,
    sizeBytes: encryptedBuf.length,
    checksum,
    latestMigration,
    rowCounts,
  };
}

export async function validateBackupArchive({ fileBuffer, passphrase = '', db = pool } = {}) {
  const zipBuf = decryptArchiveBuffer(fileBuffer, passphrase);
  let zip;
  try {
    zip = await JSZip.loadAsync(zipBuf);
  } catch {
    throw new AppError('Backup archive is corrupted.', {
      statusCode: 400,
      code: 'BACKUP_INVALID_FILE',
    });
  }

  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) {
    throw new AppError('Backup manifest.json is missing.', {
      statusCode: 400,
      code: 'BACKUP_INVALID_FILE',
    });
  }

  const manifest = JSON.parse(await manifestFile.async('string'));
  if (!manifest || !Array.isArray(manifest.tables) || !Array.isArray(manifest.order)) {
    throw new AppError('Backup manifest is malformed.', {
      statusCode: 400,
      code: 'BACKUP_INVALID_FILE',
    });
  }

  const currentMigration = await getLatestMigration(db);
  if (String(manifest.latestMigration || '') !== String(currentMigration)) {
    throw new AppError(
      `Migration mismatch: backup is at ${manifest.latestMigration}, but database is at ${currentMigration}.`,
      { statusCode: 409, code: 'MIGRATION_MISMATCH' }
    );
  }

  const parsedTables = new Map();
  const preview = [];

  for (const entry of manifest.tables) {
    if (EXCLUDED_BACKUP_TABLES.has(entry.name)) continue;
    const f = zip.file(`tables/${entry.name}.ndjson`);
    if (!f) {
      throw new AppError(`Missing table data for ${entry.name}.`, {
        statusCode: 400,
        code: 'BACKUP_CHECKSUM_MISMATCH',
      });
    }
    const rawBuf = await f.async('nodebuffer');
    if (sha256Hex(rawBuf) !== entry.sha256) {
      throw new AppError(`Checksum mismatch for table ${entry.name}. File may be tampered or corrupted.`, {
        statusCode: 400,
        code: 'BACKUP_CHECKSUM_MISMATCH',
      });
    }
    const lines = rawBuf.toString('utf8').split('\n').filter(Boolean);
    const rows = lines.map((line) => JSON.parse(line));
    parsedTables.set(entry.name, rows);

    let currentRows = 0;
    try {
      const cntRes = await db.query(`SELECT COUNT(*)::int AS c FROM ${safeIdent(entry.name)}`);
      currentRows = cntRes.rows[0]?.c ?? 0;
    } catch {
      currentRows = 0;
    }
    preview.push({
      name: entry.name,
      backupRows: rows.length,
      currentRows,
    });
  }

  return {
    manifest,
    preview,
    parsedTables,
    order: manifest.order.filter((t) => !EXCLUDED_BACKUP_TABLES.has(t) && parsedTables.has(t)),
  };
}

export async function executeLogicalRestore({
  db = pool,
  parsedArchive,
  onProgress = () => {},
} = {}) {
  const { order, parsedTables } = parsedArchive;
  const client = typeof db.connect === 'function' ? await db.connect() : db;
  const ownsClient = client !== db;

  try {
    await client.query('BEGIN');

    // 1. Delete in reverse topological order (children before parents)
    const reverseOrder = [...order].reverse();
    for (let i = 0; i < reverseOrder.length; i += 1) {
      const table = reverseOrder[i];
      await client.query(`DELETE FROM ${safeIdent(table)}`);
    }
    onProgress(35, 'Cleared existing tables; restoring rows...');

    // 2. Insert in forward topological order preserving identity values
    for (let i = 0; i < order.length; i += 1) {
      const table = order[i];
      const rows = parsedTables.get(table) || [];
      if (rows.length === 0) continue;

      const colMetaRes = await client.query(
        `SELECT column_name, data_type, is_identity
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1`,
        [table]
      );
      const colTypes = new Map(colMetaRes.rows.map((r) => [r.column_name, r]));
      const cols = Object.keys(rows[0]).filter((c) => colTypes.has(c));
      if (cols.length === 0) continue;

      const hasIdentityCol = cols.some((c) => colTypes.get(c)?.is_identity === 'YES');
      const colListSql = cols.map(safeIdent).join(', ');
      const overridingSql = hasIdentityCol ? 'OVERRIDING SYSTEM VALUE ' : '';

      const CHUNK = 100;
      for (let offset = 0; offset < rows.length; offset += CHUNK) {
        const chunk = rows.slice(offset, offset + CHUNK);
        const values = [];
        const tuples = chunk.map((row, rIdx) => {
          const placeholders = cols.map((col, cIdx) => {
            let val = row[col];
            const dt = colTypes.get(col)?.data_type;
            if (val !== null && val !== undefined && (dt === 'jsonb' || dt === 'json')) {
              val = JSON.stringify(val);
            }
            values.push(val);
            return `$${rIdx * cols.length + cIdx + 1}`;
          });
          return `(${placeholders.join(', ')})`;
        });
        await client.query(
          `INSERT INTO ${safeIdent(table)} (${colListSql}) ${overridingSql}VALUES ${tuples.join(', ')}`,
          values
        );
      }

      if (cols.includes('id')) {
        await client.query(
          `SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE((SELECT MAX(id) FROM ${safeIdent(table)}), 1), EXISTS (SELECT 1 FROM ${safeIdent(table)}))`,
          [table]
        ).catch(() => {});
      }

      const pct = 35 + Math.round(((i + 1) / Math.max(order.length, 1)) * 60);
      onProgress(pct, `Restored ${table} (${rows.length} rows)`);
    }

    await client.query('COMMIT');
    onProgress(100, 'Restore committed');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    if (ownsClient && typeof client.release === 'function') {
      client.release();
    }
  }
}

export function getBackupTempPath(jobId) {
  return path.join(os.tmpdir(), `sh-backup-${Number(jobId)}.shbak`);
}

export async function cleanupTempFile(filePath) {
  if (!filePath) return;
  await fs.unlink(filePath).catch(() => {});
}
