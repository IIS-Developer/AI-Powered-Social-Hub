// Sets easy demo login credentials and per-user permission overrides.
// Idempotent — safe to re-run.
import { query, withTransaction } from '../src/config/db.js';
import { hashPassword } from '../src/utils/password.js';

const STAFF_ALLOWED = [
  'dashboard:view',
  'contacts:view', 'contacts:add', 'contacts:edit', 'contacts:import', 'contacts:export',
  'dynamic_fields:view',
  'whatsapp:view', 'whatsapp:add', 'whatsapp:edit',
  'campaigns:view', 'campaigns:add', 'campaigns:edit', 'campaigns:send',
  'pdf_templates:view', 'pdf_templates:add', 'pdf_templates:edit',
  'pdf_generation:view', 'pdf_generation:add', 'pdf_generation:export',
  'pdf_delivery:view', 'pdf_delivery:send',
  'reports:view',
  // intentionally NOT granted: users:*  → Team & Permissions greys out
];

const DEMO = [
  { clientCode: 'election-demo', adminEmail: 'admin@election-demo.local', staffEmail: 'staff@election-demo.local' },
  { clientCode: 'wedding-demo', adminEmail: 'admin@wedding-demo.local', staffEmail: 'staff@wedding-demo.local' },
];

const ADMIN_PASSWORD = 'Admin@123';
const STAFF_PASSWORD = 'Staff@123';

const adminHash = await hashPassword(ADMIN_PASSWORD);
const staffHash = await hashPassword(STAFF_PASSWORD);

for (const d of DEMO) {
  const { rows: clients } = await query('SELECT id FROM clients WHERE client_code = $1', [d.clientCode]);
  if (!clients.length) { console.log(`skip ${d.clientCode}: client missing`); continue; }
  const clientId = Number(clients[0].id);

  // Admin — full access by user_type, password reset to demo value
  await query(
    `INSERT INTO client_users (client_id, full_name, email, password_hash, user_type, is_active)
     VALUES ($1, 'Demo Admin', $2, $3, 'client_admin', TRUE)
     ON CONFLICT (client_id, email) DO UPDATE SET password_hash = EXCLUDED.password_hash, user_type = 'client_admin', is_active = TRUE, deleted_at = NULL`,
    [clientId, d.adminEmail, adminHash]
  );

  // Staff — password + explicit allow overrides (everything else denied)
  const { rows: staffRows } = await query(
    `INSERT INTO client_users (client_id, full_name, email, password_hash, user_type, is_active)
     VALUES ($1, 'Demo Staff', $2, $3, 'client_staff', TRUE)
     ON CONFLICT (client_id, email) DO UPDATE SET password_hash = EXCLUDED.password_hash, user_type = 'client_staff', is_active = TRUE, deleted_at = NULL
     RETURNING id`,
    [clientId, d.staffEmail, staffHash]
  );
  const staffId = Number(staffRows[0].id);

  await withTransaction(async (tx) => {
    await tx.query('DELETE FROM user_permission_overrides WHERE client_id = $1 AND user_id = $2', [clientId, staffId]);
    for (const code of STAFF_ALLOWED) {
      await tx.query(
        `INSERT INTO user_permission_overrides (client_id, user_id, permission_id, effect)
         SELECT $1, $2, p.id, 'allow' FROM permissions p WHERE p.code = $3`,
        [clientId, staffId, code]
      );
    }
  });

  console.log(`${d.clientCode}: admin=${d.adminEmail} / ${ADMIN_PASSWORD} | staff=${d.staffEmail} / ${STAFF_PASSWORD} (${STAFF_ALLOWED.length} perms allowed)`);
}

process.exit(0);
