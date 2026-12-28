import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../config/db.js';
import { hashPassword } from '../utils/password.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SEEDS_DIR = path.resolve(__dirname, './seeds');

async function runSeeds() {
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

  await pool.query(
    `UPDATE client_users SET password_hash = $1
     WHERE user_type = 'client_admin' AND email IN ('admin@election-demo.local', 'admin@wedding-demo.local')`,
    [clientAdminHash]
  );

  await pool.query(
    `UPDATE client_users SET password_hash = $1
     WHERE user_type = 'client_staff' AND email IN ('staff@election-demo.local', 'staff@wedding-demo.local')`,
    [clientStaffHash]
  );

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
