import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../config/db.js';
import { hashPassword } from '../utils/password.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SEEDS_DIR = path.resolve(__dirname, './seeds');

function isRemoteDbUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return false;
  try {
    const parsed = new URL(s);
    const host = String(parsed.hostname || '').toLowerCase();
    return host !== 'localhost' && host !== '127.0.0.1' && host !== '::1';
  } catch {
    return false;
  }
}

async function runSeeds() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('[Seed] Refusing to run demo foundation seeds when NODE_ENV=production.');
  }

  const isRemote = isRemoteDbUrl(process.env.DATABASE_URL);
  if (isRemote && process.env.ALLOW_REMOTE_DB_WRITE !== '1') {
    throw new Error('[Seed] Refusing to run seeds against a remote DATABASE_URL without ALLOW_REMOTE_DB_WRITE=1.');
  }

  if (isRemote && (!process.env.SEED_SUPERADMIN_PASSWORD || !process.env.SEED_CLIENTADMIN_PASSWORD || !process.env.SEED_CLIENTSTAFF_PASSWORD)) {
    throw new Error('[Seed] Explicit SEED_SUPERADMIN_PASSWORD, SEED_CLIENTADMIN_PASSWORD, and SEED_CLIENTSTAFF_PASSWORD are required for remote seeding.');
  }

  const files = (await fs.readdir(SEEDS_DIR))
    .filter((file) => file.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const sql = await fs.readFile(path.join(SEEDS_DIR, file), 'utf8');
    console.log(`[Seed] Running ${file}...`);
    await pool.query(sql);
  }

  // Generate genuine bcrypt password hashes for demo accounts (never hardcode real secrets)
  const superAdminHash = await hashPassword(process.env.SEED_SUPERADMIN_PASSWORD || 'Admin@12345');
  const clientAdminHash = await hashPassword(process.env.SEED_CLIENTADMIN_PASSWORD || 'Client@12345');
  const clientStaffHash = await hashPassword(process.env.SEED_CLIENTSTAFF_PASSWORD || 'Staff@12345');

  await pool.query(
    `UPDATE system_admins SET password_hash = $1 WHERE email = 'superadmin@socialhub.local'`,
    [superAdminHash]
  );

  const updatedAdmins = await pool.query(
    `UPDATE client_users SET password_hash = $1
     WHERE user_type = 'client_admin' AND email IN ('admin@election-demo.local', 'admin@wedding-demo.local')
     RETURNING id, client_id`,
    [clientAdminHash]
  );

  const updatedStaff = await pool.query(
    `UPDATE client_users SET password_hash = $1
     WHERE user_type = 'client_staff' AND email IN ('staff@election-demo.local', 'staff@wedding-demo.local')
     RETURNING id, client_id`,
    [clientStaffHash]
  );

  const seededUsers = [...updatedAdmins.rows, ...updatedStaff.rows];
  if (seededUsers.length > 0) {
    const userIds = seededUsers.map((u) => u.id);
    await pool.query(
      `UPDATE password_reset_tokens SET superseded_at = NOW() WHERE user_id = ANY($1::bigint[]) AND used_at IS NULL AND superseded_at IS NULL`,
      [userIds]
    ).catch(() => {});
    for (const u of seededUsers) {
      await pool.query(
        `INSERT INTO audit_logs (client_id, actor_type, actor_id, action, entity_type, entity_id, metadata)
         VALUES ($1, 'system', NULL, 'PASSWORD_CHANGED', 'client_user', $2, $3::jsonb)`,
        [u.client_id, u.id, JSON.stringify({ method: 'seed_script', targetUserId: Number(u.id) })]
      ).catch(() => {});
    }
  }

  console.log('[Seed] Foundation seed completed (demo credentials hashed with bcryptjs).');
}

runSeeds()
  .then(async () => {
    await pool.end();
  })
  .catch(async (err) => {
    const reason =
      err?.message ||
      err?.code ||
      (Array.isArray(err?.errors) ? err.errors.map((e) => e.message || e.code).join('; ') : String(err));
    console.error('[Seed] Failed:', reason);
    await pool.end();
    process.exit(1);
  });
