import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { pool } from '../config/db.js';
import { env } from '../config/env.js';

const { Client } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MIGRATIONS_DIR = path.resolve(__dirname, './migrations');

async function ensureDatabaseExists() {
  const targetUrl = new URL(env.databaseUrl);
  const dbName = targetUrl.pathname.replace(/^\//, '');
  if (!dbName || dbName === 'postgres') return;

  const adminUrl = new URL(env.databaseUrl);
  adminUrl.pathname = '/postgres';

  const adminClient = new Client({
    connectionString: adminUrl.toString(),
    connectionTimeoutMillis: 3000,
  });
  await adminClient.connect();
  try {
    const check = await adminClient.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [dbName]);
    if (check.rowCount === 0) {
      const safeName = `"${dbName.replace(/"/g, '""')}"`;
      await adminClient.query(`CREATE DATABASE ${safeName}`);
      console.log(`[Migrate] Created PostgreSQL database ${dbName}.`);
    }
  } finally {
    await adminClient.end();
  }
}

async function runMigrations() {
  await ensureDatabaseExists();
  const files = (await fs.readdir(MIGRATIONS_DIR))
    .filter((file) => file.endsWith('.sql'))
    .sort();

  if (files.length === 0) {
    console.log('[Migrate] No SQL migration files found.');
    return;
  }

  // schema_migrations may not exist yet on a fresh database — the first
  // migration file creates it. Treat a missing table as "nothing applied".
  const appliedRes = await pool
    .query(`SELECT version FROM schema_migrations`)
    .catch(() => ({ rows: [] }));
  const applied = new Set(appliedRes.rows.map((r) => r.version));

  for (const file of files) {
    const version = file.replace(/\.sql$/i, '');
    if (applied.has(version)) {
      console.log(`[Migrate] ${file} already applied — skipping.`);
      continue;
    }
    const filePath = path.join(MIGRATIONS_DIR, file);
    const sql = await fs.readFile(filePath, 'utf8');
    console.log(`[Migrate] Applying ${file}...`);
    await pool.query(sql);
    // Record the migration (files that self-record use ON CONFLICT DO NOTHING,
    // so this is safe either way).
    await pool.query(
      `INSERT INTO schema_migrations (version, description) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING`,
      [version, file]
    );
    console.log(`[Migrate] Applied ${file}.`);
  }
}

runMigrations()
  .then(async () => {
    await pool.end();
    console.log('[Migrate] All migrations completed.');
  })
  .catch(async (err) => {
    const reason =
      err?.message ||
      err?.code ||
      (Array.isArray(err?.errors) ? err.errors.map((e) => e.message || e.code).join('; ') : String(err));
    console.error('[Migrate] Failed:', reason);
    await pool.end();
    process.exit(1);
  });
