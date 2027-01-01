import { pool } from '../config/db.js';

const EXPECTED_TABLES = [
  // 1. Core & clients
  'system_admins', 'clients', 'client_limits', 'subscriptions', 'client_modules', 'system_settings',
  'platform_sidebar_settings',
  // 2. Users & permissions
  'client_users', 'roles', 'permissions', 'role_permissions', 'user_roles',
  'user_permission_overrides', 'user_devices', 'login_history', 'send_verification_tokens', 'password_reset_tokens', 'password_reset_otps',
  // 3. Dynamic fields
  'custom_fields', 'custom_field_options', 'custom_field_versions', 'client_form_configurations',
  // 4. Contacts & Excel
  'contacts', 'contact_groups', 'contact_group_members', 'import_jobs',
  'import_job_errors', 'import_mappings', 'contact_custom_history',
  // 5. WhatsApp
  'whatsapp_accounts', 'whatsapp_sessions', 'whatsapp_account_users', 'message_templates',
  'campaigns', 'campaign_recipients', 'messages', 'message_status_history',
  'whatsapp_webhooks', 'sending_queue', 'opt_out_records',
  // 6. PDF & delivery
  'pdf_templates', 'pdf_template_versions', 'pdf_field_mappings', 'pdf_template_assets',
  'pdf_generation_jobs', 'generated_documents', 'document_delivery',
  // 7. Common
  'file_storage', 'audit_logs', 'notifications', 'background_jobs', 'api_logs', 'client_error_logs', 'error_logs', 'db_backup_jobs',
  // 8. Releases
  'app_releases', 'release_targets', 'user_release_views',
  // Migrations
  'schema_migrations',
];

async function verifyWorkflow() {
  console.log('[DB Verify] Checking PostgreSQL connection and Day 1 schema...');

  const tableRes = await pool.query(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public'
     ORDER BY table_name`
  );
  const existing = new Set(tableRes.rows.map((r) => r.table_name));
  const missing = EXPECTED_TABLES.filter((t) => !existing.has(t));

  if (missing.length > 0) {
    console.error('[DB Verify] Missing tables:', missing.join(', '));
    console.error('[DB Verify] Run `npm run db:migrate` first.');
    process.exitCode = 1;
    return;
  }

  const [migRes, idxRes, countsRes, colRes] = await Promise.all([
    pool.query(`SELECT version, applied_at FROM schema_migrations ORDER BY applied_at DESC`),
    pool.query(
      `SELECT COUNT(*)::int AS total
       FROM pg_indexes
       WHERE schemaname = 'public' AND indexdef LIKE '%(client_id%'`
    ),
    pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM system_admins) AS super_admins,
        (SELECT COUNT(*)::int FROM clients) AS clients,
        (SELECT COUNT(*)::int FROM client_users) AS client_users,
        (SELECT COUNT(*)::int FROM permissions) AS permissions,
        (SELECT COUNT(*)::int FROM custom_fields) AS custom_fields,
        (SELECT COUNT(*)::int FROM contacts) AS contacts,
        (SELECT COUNT(*)::int FROM app_releases) AS releases
    `),
    pool.query(`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (
          (table_name = 'contacts' AND column_name = 'whatsapp_status')
          OR (table_name = 'campaigns' AND column_name IN ('scheduled_at', 'media_type'))
          OR (table_name = 'document_delivery' AND column_name = 'scheduled_at')
          OR (table_name = 'message_templates' AND column_name = 'translations')
          OR (table_name = 'client_users' AND column_name = 'username')
        )
    `),
  ]);

  if (colRes.rowCount < 6) {
    throw new Error(`Missing Batch 2-4 / username upgrade columns (found ${colRes.rowCount}/6). Run db:migrate first.`);
  }

  console.log(`[DB Verify] OK: All ${EXPECTED_TABLES.length} expected tables and Batch 2-4 columns exist.`);
  console.log(`[DB Verify] Migrations applied: ${migRes.rows.map((r) => r.version).join(', ') || 'none'}`);
  console.log(`[DB Verify] Tenant-first (client_id) indexes: ${idxRes.rows[0].total}`);
  console.log('[DB Verify] Seed row counts:', countsRes.rows[0]);
}

verifyWorkflow()
  .catch((err) => {
    const reason =
      err?.message ||
      err?.code ||
      (Array.isArray(err?.errors) ? err.errors.map((e) => e.message || e.code).join('; ') : String(err));
    console.error('[DB Verify] Failed:', reason);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
