import pg from 'pg';
import { env } from './env.js';

const { Pool } = pg;

const STATEMENT_TIMEOUT_MS = Number(process.env.PG_STATEMENT_TIMEOUT_MS || 15000);
const isVercel = Boolean(process.env.VERCEL);
const POOL_MAX = Number(process.env.PG_POOL_MAX || (isVercel ? 3 : 5));
const DEADLOCK_CODES = new Set(['40P01', '40001']);

export const pool = new Pool({
  connectionString: env.databaseUrl,
  max: Number.isFinite(POOL_MAX) && POOL_MAX > 0 ? POOL_MAX : (isVercel ? 3 : 5),
  idleTimeoutMillis: isVercel ? 5000 : 10000,
  connectionTimeoutMillis: 10000,
  allowExitOnIdle: isVercel,
  statement_timeout: Number.isFinite(STATEMENT_TIMEOUT_MS) && STATEMENT_TIMEOUT_MS > 0 ? STATEMENT_TIMEOUT_MS : 15000,
});

pool.on('error', (err) => {
  console.error(
    JSON.stringify({
      level: 'error',
      scope: 'pg_pool',
      code: err?.code || null,
      message: err?.message || 'Unexpected PostgreSQL idle client error',
    })
  );
});

/**
 * Execute a parameterized query on the shared pool.
 */
export async function query(text, params = []) {
  return pool.query(text, params);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Execute a callback inside a PostgreSQL transaction with automatic commit/rollback.
 * Retries the whole transaction up to 3 attempts on deadlock (40P01) or
 * serialization failure (40001) unless { retryOnDeadlock: false } is passed.
 */
export async function withTransaction(fn, { retryOnDeadlock = true } = {}) {
  const maxAttempts = retryOnDeadlock ? 3 : 1;
  let lastErr;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await Promise.resolve(client.query('ROLLBACK')).catch(() => {});
      lastErr = err;
      const isDeadlock = err && typeof err.code === 'string' && DEADLOCK_CODES.has(err.code);
      if (!isDeadlock || attempt >= maxAttempts) {
        throw err;
      }
      const jitterMs = Math.floor((50 + Math.random() * 100) * attempt);
      await sleep(jitterMs);
    } finally {
      client.release();
    }
  }

  throw lastErr;
}

/**
 * Enforce explicit client_id argument for tenant-scoped queries.
 */
export async function tenantQuery(clientId, text, params = []) {
  if (!clientId) {
    throw new Error('Tenant isolation error: clientId is required for tenantQuery.');
  }
  return pool.query(text, [clientId, ...params]);
}
