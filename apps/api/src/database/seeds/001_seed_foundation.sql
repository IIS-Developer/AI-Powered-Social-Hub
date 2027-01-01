-- =============================================================================
-- AI Powered Social Hub - Foundation Sample Seed Data
-- Default local test passwords (hashed by `npm run db:seed` using bcryptjs):
--   Super Admin : superadmin@socialhub.local  / Admin@12345
--   Client Admin: admin@election-demo.local   / Client@12345
--   Client Staff: staff@election-demo.local   / Staff@12345
--   Client 2    : admin@wedding-demo.local    / Client@12345
-- =============================================================================

BEGIN;

-- 1. Super Admin
INSERT INTO system_admins (full_name, email, password_hash, is_active)
VALUES (
  'Platform Super Admin',
  'superadmin@socialhub.local',
  '$2a$10$REPLACE_BY_SEED_SCRIPT_OR_USE_NPM_RUN_DB_SEED',
  TRUE
)
ON CONFLICT (email) DO NOTHING;

-- 2. System Permissions (module:action matrix)
INSERT INTO permissions (module_key, action_key, code, description)
VALUES
  ('dashboard', 'view', 'dashboard:view', 'View client dashboard'),
  ('users', 'view', 'users:view', 'View staff users'),
  ('users', 'add', 'users:add', 'Add staff users'),
  ('users', 'edit', 'users:edit', 'Edit staff users'),
  ('users', 'delete', 'users:delete', 'Deactivate staff users'),
  ('dynamic_fields', 'view', 'dynamic_fields:view', 'View dynamic fields'),
  ('dynamic_fields', 'add', 'dynamic_fields:add', 'Create dynamic fields'),
  ('dynamic_fields', 'edit', 'dynamic_fields:edit', 'Edit dynamic fields'),
  ('contacts', 'view', 'contacts:view', 'View contacts and groups'),
  ('contacts', 'add', 'contacts:add', 'Add contacts'),
  ('contacts', 'edit', 'contacts:edit', 'Edit contacts'),
  ('contacts', 'delete', 'contacts:delete', 'Deactivate contacts'),
  ('contacts', 'import', 'contacts:import', 'Import contacts from Excel'),
  ('contacts', 'export', 'contacts:export', 'Export contacts'),
  ('whatsapp', 'view', 'whatsapp:view', 'View WhatsApp accounts'),
  ('whatsapp', 'add', 'whatsapp:add', 'Connect WhatsApp accounts'),
  ('whatsapp', 'edit', 'whatsapp:edit', 'Manage WhatsApp settings'),
  ('campaigns', 'view', 'campaigns:view', 'View message templates & campaigns'),
  ('campaigns', 'add', 'campaigns:add', 'Create message templates & campaigns'),
  ('campaigns', 'edit', 'campaigns:edit', 'Edit templates & pause/cancel campaigns'),
  ('campaigns', 'send', 'campaigns:send', 'Start bulk WhatsApp campaigns'),
  ('pdf_templates', 'view', 'pdf_templates:view', 'View PDF templates & mappings'),
  ('pdf_templates', 'add', 'pdf_templates:add', 'Upload PDF templates'),
  ('pdf_templates', 'edit', 'pdf_templates:edit', 'Edit mappings and template settings'),
  ('pdf_templates', 'delete', 'pdf_templates:delete', 'Archive/deactivate PDF templates'),
  ('pdf_generation', 'view', 'pdf_generation:view', 'View PDF generation jobs & files'),
  ('pdf_generation', 'add', 'pdf_generation:add', 'Generate personalized PDFs'),
  ('pdf_generation', 'export', 'pdf_generation:export', 'Download generated PDFs'),
  ('pdf_delivery', 'view', 'pdf_delivery:view', 'View WhatsApp PDF delivery history'),
  ('pdf_delivery', 'send', 'pdf_delivery:send', 'Send personalized PDFs via WhatsApp'),
  ('reports', 'view', 'reports:view', 'View client usage and delivery reports')
ON CONFLICT (code) DO NOTHING;

-- 3. Client Organizations
INSERT INTO clients (client_code, name, industry_type, contact_email, contact_phone, status, is_active)
VALUES
  ('election-demo', 'Ward 12 Civic Outreach', 'Election Campaign', 'admin@election-demo.local', '9000000001', 'active', TRUE),
  ('wedding-demo', 'Royal Celebrations Studio', 'Wedding Invitations', 'admin@wedding-demo.local', '9000000002', 'active', TRUE)
ON CONFLICT (client_code) DO UPDATE SET
  name = EXCLUDED.name,
  industry_type = EXCLUDED.industry_type;

-- 4. Client Limits & Subscriptions
INSERT INTO client_limits (client_id, max_users, max_devices_per_user, max_whatsapp_accounts, max_monthly_messages, max_monthly_pdfs, max_storage_mb)
SELECT c.id, 15, 3, 2, 10000, 5000, 2048
FROM clients c
ON CONFLICT (client_id) DO NOTHING;

INSERT INTO subscriptions (client_id, plan_name, status, starts_at, metadata)
SELECT c.id,
       CASE WHEN c.client_code = 'election-demo' THEN 'Outreach Pro' ELSE 'Studio Growth' END,
       'active',
       NOW(),
       '{"billingCycle": "monthly"}'::jsonb
FROM clients c
WHERE NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.client_id = c.id);

-- 5. Enabled Modules per Client
INSERT INTO client_modules (client_id, module_key, is_enabled)
SELECT c.id, m.module_key, TRUE
FROM clients c
CROSS JOIN (
  VALUES
    ('dashboard'), ('users'), ('dynamic_fields'), ('contacts'),
    ('whatsapp'), ('campaigns'), ('pdf_templates'),
    ('pdf_generation'), ('pdf_delivery'), ('reports'), ('whats_new')
) AS m(module_key)
ON CONFLICT (client_id, module_key) DO NOTHING;

-- 6. Default Roles per Client
INSERT INTO roles (client_id, role_key, name, description, is_system_role)
SELECT c.id, r.role_key, r.name, r.description, TRUE
FROM clients c
CROSS JOIN (
  VALUES
    ('client_admin', 'Owner — Client Admin', 'Full access within Super Admin assigned client modules and limits'),
    ('campaign_operator', 'Operations Staff', 'Day-to-day staff: manages contacts, PDF templates, generation, and WhatsApp delivery')
) AS r(role_key, name, description)
ON CONFLICT DO NOTHING;

-- Grant all permissions to client_admin role; operational subset to campaign_operator
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.role_key = 'client_admin'
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'dashboard:view', 'contacts:view', 'contacts:add', 'contacts:edit', 'contacts:import',
  'pdf_templates:view', 'pdf_templates:edit',
  'pdf_generation:view', 'pdf_generation:add', 'pdf_generation:export',
  'pdf_delivery:view', 'pdf_delivery:send', 'reports:view'
)
WHERE r.role_key = 'campaign_operator'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- 7. Client Users
INSERT INTO client_users (client_id, full_name, email, username, mobile, password_hash, user_type, is_active)
SELECT c.id, 'Aarav Mehta', 'admin@election-demo.local', 'election.admin', '9000000011',
       '$2a$10$REPLACE_BY_SEED_SCRIPT_OR_USE_NPM_RUN_DB_SEED', 'client_admin', TRUE
FROM clients c WHERE c.client_code = 'election-demo'
ON CONFLICT (client_id, email) DO UPDATE SET full_name = EXCLUDED.full_name;

INSERT INTO client_users (client_id, full_name, email, username, mobile, password_hash, user_type, is_active)
SELECT c.id, 'Diya Sharma', 'staff@election-demo.local', 'election.staff', '9000000012',
       '$2a$10$REPLACE_BY_SEED_SCRIPT_OR_USE_NPM_RUN_DB_SEED', 'client_staff', TRUE
FROM clients c WHERE c.client_code = 'election-demo'
ON CONFLICT (client_id, email) DO UPDATE SET full_name = EXCLUDED.full_name;

INSERT INTO client_users (client_id, full_name, email, username, mobile, password_hash, user_type, is_active)
SELECT c.id, 'Rohan Desai', 'admin@wedding-demo.local', 'wedding.admin', '9000000021',
       '$2a$10$REPLACE_BY_SEED_SCRIPT_OR_USE_NPM_RUN_DB_SEED', 'client_admin', TRUE
FROM clients c WHERE c.client_code = 'wedding-demo'
ON CONFLICT (client_id, email) DO UPDATE SET full_name = EXCLUDED.full_name;

-- Assign roles to users
INSERT INTO user_roles (client_id, user_id, role_id)
SELECT u.client_id, u.id, r.id
FROM client_users u
JOIN roles r ON r.client_id = u.client_id
  AND ((u.user_type = 'client_admin' AND r.role_key = 'client_admin')
       OR (u.user_type = 'client_staff' AND r.role_key = 'campaign_operator'))
ON CONFLICT (client_id, user_id, role_id) DO NOTHING;

-- 8. Dynamic Fields & Dropdown Options
INSERT INTO custom_fields (client_id, field_key, label, field_type, is_required, placeholder, allow_excel_import, allow_pdf_mapping, display_order)
SELECT c.id, f.field_key, f.label, f.field_type, f.is_required, f.placeholder, TRUE, TRUE, f.display_order
FROM clients c
CROSS JOIN (
  VALUES
    ('voter_name', 'Voter Name', 'text', TRUE, 'Enter voter full name', 1),
    ('ward_number', 'Ward Number', 'number', TRUE, 'e.g. 12', 2),
    ('booth_number', 'Booth Number', 'text', TRUE, 'e.g. B-04', 3),
    ('voting_location', 'Voting Location', 'textarea', FALSE, 'School or community center', 4)
) AS f(field_key, label, field_type, is_required, placeholder, display_order)
WHERE c.client_code = 'election-demo'
ON CONFLICT (client_id, field_key) DO NOTHING;

INSERT INTO custom_fields (client_id, field_key, label, field_type, is_required, placeholder, allow_excel_import, allow_pdf_mapping, display_order)
SELECT c.id, f.field_key, f.label, f.field_type, f.is_required, f.placeholder, TRUE, TRUE, f.display_order
FROM clients c
CROSS JOIN (
  VALUES
    ('guest_name', 'Guest Name', 'text', TRUE, 'Enter guest name', 1),
    ('family_count', 'Family Members', 'number', FALSE, 'e.g. 4', 2),
    ('ceremony_side', 'Side', 'dropdown', FALSE, 'Bride / Groom', 3)
) AS f(field_key, label, field_type, is_required, placeholder, display_order)
WHERE c.client_code = 'wedding-demo'
ON CONFLICT (client_id, field_key) DO NOTHING;

INSERT INTO custom_field_options (client_id, custom_field_id, option_label, option_value, display_order)
SELECT cf.client_id, cf.id, o.lbl, o.val, o.ord
FROM custom_fields cf
CROSS JOIN (
  VALUES ('Bride Side', 'Bride', 1), ('Groom Side', 'Groom', 2), ('Both Families', 'Both', 3)
) AS o(lbl, val, ord)
WHERE cf.field_key = 'ceremony_side'
  AND NOT EXISTS (
    SELECT 1 FROM custom_field_options cfo WHERE cfo.custom_field_id = cf.id AND cfo.option_value = o.val
  );

-- 9. Realistic Sample Contacts & Groups
INSERT INTO contacts (client_id, mobile_number, full_name, email, custom_data, consent_given, consent_at)
SELECT c.id, v.mobile_number, v.full_name, v.email, v.custom_data::jsonb, TRUE, NOW()
FROM clients c
CROSS JOIN (
  VALUES
    ('9876543210', 'Rajesh Patel', 'rajesh.patel@example.in', '{"voter_name": "Rajesh Patel", "ward_number": "1", "booth_number": "12", "voting_location": "Model School A"}'),
    ('9876543211', 'Amit Shah', 'amit.shah@example.in', '{"voter_name": "Amit Shah", "ward_number": "2", "booth_number": "15", "voting_location": "Model School B"}'),
    ('9876543212', 'Priya Joshi', 'priya.joshi@example.in', '{"voter_name": "Priya Joshi", "ward_number": "12", "booth_number": "04", "voting_location": "Nagar Prathmik Shala"}'),
    ('9876543213', 'Karan Solanki', 'karan.solanki@example.in', '{"voter_name": "Karan Solanki", "ward_number": "12", "booth_number": "04", "voting_location": "Nagar Prathmik Shala"}'),
    ('9876543214', 'Meera Trivedi', 'meera.trivedi@example.in', '{"voter_name": "Meera Trivedi", "ward_number": "12", "booth_number": "07", "voting_location": "Civic Hall Wing B"}')
) AS v(mobile_number, full_name, email, custom_data)
WHERE c.client_code = 'election-demo'
ON CONFLICT (client_id, mobile_number) DO UPDATE SET
  full_name = EXCLUDED.full_name,
  email = COALESCE(contacts.email, EXCLUDED.email);

INSERT INTO contacts (client_id, mobile_number, full_name, email, custom_data, consent_given, consent_at)
SELECT c.id, v.mobile_number, v.full_name, v.email, v.custom_data::jsonb, TRUE, NOW()
FROM clients c
CROSS JOIN (
  VALUES
    ('9876543299', 'Neha Desai', 'neha.desai@example.in', '{"guest_name": "Neha Desai & Family", "family_count": "3", "ceremony_side": "Bride"}'),
    ('9876543298', 'Vikram Gohil', 'vikram.gohil@example.in', '{"guest_name": "Vikram Gohil & Family", "family_count": "4", "ceremony_side": "Groom"}'),
    ('9876543297', 'Kavita Bhatt', 'kavita.bhatt@example.in', '{"guest_name": "Kavita Bhatt", "family_count": "2", "ceremony_side": "Both"}')
) AS v(mobile_number, full_name, email, custom_data)
WHERE c.client_code = 'wedding-demo'
ON CONFLICT (client_id, mobile_number) DO UPDATE SET
  full_name = EXCLUDED.full_name,
  email = COALESCE(contacts.email, EXCLUDED.email);

-- Demo contact groups intentionally omitted; groups are created dynamically by workspace users.

-- 10. Initial Release Note & Target
INSERT INTO app_releases (version, release_date, title, notes_markdown, highlights, module_key, status, published_at)
VALUES (
  '0.1.0',
  CURRENT_DATE,
  'Multi-Tenant WhatsApp & Personalized PDF Studio Launch',
  'Platform release featuring multi-tenant PostgreSQL architecture, Baileys WhatsApp QR and pairing support, dynamic fields, and Gujarati/Hindi Unicode PDF template mapping.',
  '["52-table multi-tenant PostgreSQL schema", "Strict tenant isolation middleware", "Baileys WhatsApp QR and pairing code support", "Gujarati, Hindi & English PDF template generation"]'::jsonb,
  'dashboard',
  'published',
  NOW()
)
ON CONFLICT (version) DO UPDATE SET
  title = EXCLUDED.title,
  notes_markdown = EXCLUDED.notes_markdown,
  highlights = EXCLUDED.highlights;

INSERT INTO release_targets (release_id, target_type)
SELECT ar.id, 'all_clients'
FROM app_releases ar
WHERE ar.version = '0.1.0'
  AND NOT EXISTS (SELECT 1 FROM release_targets rt WHERE rt.release_id = ar.id);

COMMIT;
