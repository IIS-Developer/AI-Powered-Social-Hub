import { pool } from '../apps/api/src/config/db.js';
import {
  emailSchema,
  fieldKeySchema,
  mobileSchema,
  organizationNameSchema,
  personNameSchema,
  placeholderTextSchema,
  slugSchema,
  usernameSchema,
} from '@social-hub/shared';

async function runAudit() {
  const summary = {
    clients: { checked: 0, violations: [] },
    client_users: { checked: 0, violations: [] },
    contacts: { checked: 0, violations: [] },
    custom_fields: { checked: 0, violations: [] },
    message_templates: { checked: 0, violations: [] },
  };

  try {
    const clients = await pool.query(`SELECT id, name, client_code, contact_email FROM clients WHERE deleted_at IS NULL`);
    summary.clients.checked = clients.rowCount;
    for (const r of clients.rows) {
      if (!organizationNameSchema.safeParse(r.name || '').success) summary.clients.violations.push({ id: r.id, field: 'name' });
      if (!slugSchema.safeParse(r.client_code || '').success) summary.clients.violations.push({ id: r.id, field: 'client_code' });
      if (r.contact_email && !emailSchema.safeParse(r.contact_email).success) summary.clients.violations.push({ id: r.id, field: 'contact_email' });
    }

    const users = await pool.query(`SELECT id, full_name, email, username, mobile FROM client_users WHERE deleted_at IS NULL`);
    summary.client_users.checked = users.rowCount;
    for (const r of users.rows) {
      if (!personNameSchema.safeParse(r.full_name || '').success) summary.client_users.violations.push({ id: r.id, field: 'full_name' });
      if (!emailSchema.safeParse(r.email || '').success) summary.client_users.violations.push({ id: r.id, field: 'email' });
      if (!usernameSchema.safeParse(r.username || '').success) summary.client_users.violations.push({ id: r.id, field: 'username' });
      if (r.mobile && !mobileSchema.safeParse(r.mobile).success) summary.client_users.violations.push({ id: r.id, field: 'mobile' });
    }

    const contacts = await pool.query(`SELECT id, full_name, mobile_number, email FROM contacts WHERE deleted_at IS NULL`);
    summary.contacts.checked = contacts.rowCount;
    for (const r of contacts.rows) {
      if (!personNameSchema.safeParse(r.full_name || '').success) summary.contacts.violations.push({ id: r.id, field: 'full_name' });
      if (!mobileSchema.safeParse(r.mobile_number || '').success) summary.contacts.violations.push({ id: r.id, field: 'mobile_number' });
      if (r.email && !emailSchema.safeParse(r.email).success) summary.contacts.violations.push({ id: r.id, field: 'email' });
    }

    const fields = await pool.query(`SELECT id, field_key FROM custom_fields WHERE is_active = TRUE`);
    summary.custom_fields.checked = fields.rowCount;
    for (const r of fields.rows) {
      if (!fieldKeySchema.safeParse(r.field_key || '').success) summary.custom_fields.violations.push({ id: r.id, field: 'field_key' });
    }

    const tpls = await pool.query(`SELECT id, body FROM message_templates WHERE deleted_at IS NULL`);
    summary.message_templates.checked = tpls.rowCount;
    const phSchema = placeholderTextSchema();
    for (const r of tpls.rows) {
      if (!phSchema.safeParse(r.body || '').success) summary.message_templates.violations.push({ id: r.id, field: 'body' });
    }

    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await pool.end();
  }
}

runAudit().catch((err) => {
  console.error('[Legacy Audit] Failed:', err.message);
  process.exit(1);
});
