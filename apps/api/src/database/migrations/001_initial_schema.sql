-- =============================================================================
-- AI Powered Social Hub - Initial PostgreSQL Schema (Phase 1)
-- Compatible with PostgreSQL 15+ and DBeaver ER Diagram visualization.
-- Adapted from Assignment Section 8 (MySQL -> PostgreSQL with JSONB).
--
-- Multi-tenant rule:
--   Every client-scoped table includes client_id (NOT NULL) and tenant indexes
--   place client_id first so queries are fast and isolated by tenant.
-- Delete rule:
--   Users, contacts, clients, and templates use soft delete (is_active / deleted_at).
--   Message, delivery, and audit history are never hard-deleted.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(100) PRIMARY KEY,
  description TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- 1. CORE AND CLIENTS
-- =============================================================================

CREATE TABLE IF NOT EXISTS system_admins (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE system_admins IS 'Platform-level Super Admins who manage clients, limits, modules, and releases.';

CREATE TABLE IF NOT EXISTS clients (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_code VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  industry_type VARCHAR(100),
  contact_email VARCHAR(255),
  contact_phone VARCHAR(30),
  status VARCHAR(30) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'inactive')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at TIMESTAMPTZ,
  created_by BIGINT REFERENCES system_admins(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE clients IS 'Tenants (businesses, election campaigns, wedding planners, organizations). Primary tenant boundary via id (referenced as client_id).';

CREATE INDEX IF NOT EXISTS idx_clients_status_active ON clients (status, is_active) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS client_limits (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL UNIQUE REFERENCES clients(id) ON DELETE RESTRICT,
  max_users INT NOT NULL DEFAULT 10 CHECK (max_users >= 0),
  max_devices_per_user INT NOT NULL DEFAULT 3 CHECK (max_devices_per_user >= 1),
  max_whatsapp_accounts INT NOT NULL DEFAULT 2 CHECK (max_whatsapp_accounts >= 0),
  max_monthly_messages INT NOT NULL DEFAULT 5000 CHECK (max_monthly_messages >= 0),
  max_monthly_pdfs INT NOT NULL DEFAULT 2000 CHECK (max_monthly_pdfs >= 0),
  max_storage_mb INT NOT NULL DEFAULT 1024 CHECK (max_storage_mb >= 0),
  updated_by BIGINT REFERENCES system_admins(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE client_limits IS 'Super Admin enforced quotas per client for users, devices, WhatsApp accounts, messages, PDFs, and storage.';

CREATE TABLE IF NOT EXISTS subscriptions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  plan_name VARCHAR(100) NOT NULL DEFAULT 'starter',
  status VARCHAR(30) NOT NULL DEFAULT 'trial' CHECK (status IN ('trial', 'active', 'past_due', 'cancelled')),
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_client_status ON subscriptions (client_id, status);

CREATE TABLE IF NOT EXISTS client_modules (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  module_key VARCHAR(64) NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_by BIGINT REFERENCES system_admins(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, module_key)
);
CREATE INDEX IF NOT EXISTS idx_client_modules_client_enabled ON client_modules (client_id, module_key, is_enabled);

CREATE TABLE IF NOT EXISTS system_settings (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  setting_key VARCHAR(100) NOT NULL UNIQUE,
  setting_value JSONB NOT NULL DEFAULT '{}'::jsonb,
  description TEXT,
  updated_by BIGINT REFERENCES system_admins(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- 2. USERS AND PERMISSIONS
-- =============================================================================

CREATE TABLE IF NOT EXISTS client_users (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(255) NOT NULL,
  mobile VARCHAR(30),
  password_hash TEXT NOT NULL,
  user_type VARCHAR(30) NOT NULL DEFAULT 'client_staff' CHECK (user_type IN ('client_admin', 'client_staff')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, email)
);
COMMENT ON TABLE client_users IS 'Client Admin and Client Staff accounts scoped strictly to a client_id.';
CREATE INDEX IF NOT EXISTS idx_client_users_client_active ON client_users (client_id, is_active) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_client_users_email ON client_users (email);

CREATE TABLE IF NOT EXISTS roles (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT REFERENCES clients(id) ON DELETE RESTRICT,
  role_key VARCHAR(64) NOT NULL,
  name VARCHAR(100) NOT NULL,
  description TEXT,
  is_system_role BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_system_key ON roles (role_key) WHERE client_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_client_key ON roles (client_id, role_key) WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_roles_client_active ON roles (client_id, is_active);

CREATE TABLE IF NOT EXISTS permissions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  module_key VARCHAR(64) NOT NULL,
  action_key VARCHAR(32) NOT NULL,
  code VARCHAR(100) NOT NULL UNIQUE,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS role_permissions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  role_id BIGINT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id BIGINT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS user_roles (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  user_id BIGINT NOT NULL REFERENCES client_users(id) ON DELETE CASCADE,
  role_id BIGINT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, user_id, role_id)
);
CREATE INDEX IF NOT EXISTS idx_user_roles_client_user ON user_roles (client_id, user_id);

CREATE TABLE IF NOT EXISTS user_permission_overrides (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  user_id BIGINT NOT NULL REFERENCES client_users(id) ON DELETE CASCADE,
  permission_id BIGINT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  effect VARCHAR(10) NOT NULL CHECK (effect IN ('allow', 'deny')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, user_id, permission_id)
);
CREATE INDEX IF NOT EXISTS idx_user_perm_overrides_client_user ON user_permission_overrides (client_id, user_id);

CREATE TABLE IF NOT EXISTS user_devices (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT REFERENCES clients(id) ON DELETE RESTRICT,
  actor_type VARCHAR(20) NOT NULL CHECK (actor_type IN ('super_admin', 'client_user')),
  actor_id BIGINT NOT NULL,
  device_fingerprint VARCHAR(255) NOT NULL,
  device_name VARCHAR(150),
  user_agent TEXT,
  ip_address VARCHAR(64),
  refresh_token_hash TEXT,
  refresh_expires_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  revoked_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE user_devices IS 'Active login sessions, refresh token hashes, and device tracking for session management and device limits.';
CREATE INDEX IF NOT EXISTS idx_user_devices_actor_active ON user_devices (client_id, actor_type, actor_id, is_active);

CREATE TABLE IF NOT EXISTS login_history (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT REFERENCES clients(id) ON DELETE RESTRICT,
  actor_type VARCHAR(20) NOT NULL CHECK (actor_type IN ('super_admin', 'client_user', 'unknown')),
  actor_id BIGINT,
  email VARCHAR(255) NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('success', 'failed', 'blocked')),
  failure_reason TEXT,
  ip_address VARCHAR(64),
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_login_history_client_created ON login_history (client_id, created_at DESC);

-- =============================================================================
-- 3. DYNAMIC FIELDS
-- =============================================================================

CREATE TABLE IF NOT EXISTS custom_fields (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  field_key VARCHAR(80) NOT NULL,
  label VARCHAR(150) NOT NULL,
  field_type VARCHAR(30) NOT NULL CHECK (
    field_type IN (
      'text', 'number', 'mobile', 'email', 'date', 'dropdown',
      'textarea', 'checkbox', 'radio', 'file_upload', 'image_upload', 'qr_code'
    )
  ),
  is_required BOOLEAN NOT NULL DEFAULT FALSE,
  placeholder VARCHAR(255),
  default_value TEXT,
  validation_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
  min_length INT,
  max_length INT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_key_locked BOOLEAN NOT NULL DEFAULT FALSE,
  allow_excel_import BOOLEAN NOT NULL DEFAULT TRUE,
  allow_pdf_mapping BOOLEAN NOT NULL DEFAULT TRUE,
  display_order INT NOT NULL DEFAULT 0,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, field_key)
);
COMMENT ON TABLE custom_fields IS 'Per-client dynamic schema definitions. Never add SQL columns per field; values live in contacts.custom_data JSONB.';
CREATE INDEX IF NOT EXISTS idx_custom_fields_client_order ON custom_fields (client_id, is_active, display_order);

CREATE TABLE IF NOT EXISTS custom_field_options (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  custom_field_id BIGINT NOT NULL REFERENCES custom_fields(id) ON DELETE CASCADE,
  option_label VARCHAR(150) NOT NULL,
  option_value VARCHAR(150) NOT NULL,
  display_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE INDEX IF NOT EXISTS idx_custom_field_options_client_field ON custom_field_options (client_id, custom_field_id, display_order);

CREATE TABLE IF NOT EXISTS custom_field_versions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  custom_field_id BIGINT NOT NULL REFERENCES custom_fields(id) ON DELETE CASCADE,
  version_number INT NOT NULL,
  snapshot JSONB NOT NULL,
  changed_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_custom_field_versions_client ON custom_field_versions (client_id, custom_field_id, version_number DESC);

CREATE TABLE IF NOT EXISTS client_form_configurations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  form_key VARCHAR(80) NOT NULL,
  layout_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, form_key)
);

-- =============================================================================
-- 4. COMMON FILE STORAGE & AUDIT (declared before tables referencing file_storage)
-- =============================================================================

CREATE TABLE IF NOT EXISTS file_storage (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT REFERENCES clients(id) ON DELETE RESTRICT,
  storage_provider VARCHAR(30) NOT NULL DEFAULT 'local' CHECK (storage_provider IN ('local', 's3')),
  bucket_or_root VARCHAR(150) NOT NULL DEFAULT 'storage',
  relative_path TEXT NOT NULL,
  original_filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  sha256 VARCHAR(64),
  is_private BOOLEAN NOT NULL DEFAULT TRUE,
  uploaded_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_file_storage_client_created ON file_storage (client_id, created_at DESC);

-- =============================================================================
-- 5. CONTACTS AND EXCEL
-- =============================================================================

CREATE TABLE IF NOT EXISTS contacts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  mobile_number VARCHAR(30) NOT NULL,
  full_name VARCHAR(200),
  email VARCHAR(255),
  custom_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  consent_given BOOLEAN NOT NULL DEFAULT FALSE,
  consent_at TIMESTAMPTZ,
  is_opted_out BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at TIMESTAMPTZ,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, mobile_number)
);
COMMENT ON TABLE contacts IS 'Tenant-isolated contact records with JSONB custom_data for client dynamic fields.';
CREATE INDEX IF NOT EXISTS idx_contacts_client_active ON contacts (client_id, is_active, is_opted_out) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_contacts_custom_data_gin ON contacts USING GIN (custom_data);

CREATE TABLE IF NOT EXISTS contact_groups (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  name VARCHAR(150) NOT NULL,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at TIMESTAMPTZ,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, name)
);
CREATE INDEX IF NOT EXISTS idx_contact_groups_client ON contact_groups (client_id, is_active);

CREATE TABLE IF NOT EXISTS contact_group_members (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  group_id BIGINT NOT NULL REFERENCES contact_groups(id) ON DELETE CASCADE,
  contact_id BIGINT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, group_id, contact_id)
);
CREATE INDEX IF NOT EXISTS idx_contact_group_members_client_group ON contact_group_members (client_id, group_id);

CREATE TABLE IF NOT EXISTS import_jobs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  file_storage_id BIGINT REFERENCES file_storage(id),
  status VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'validating', 'processing', 'completed', 'failed')),
  total_rows INT NOT NULL DEFAULT 0,
  valid_rows INT NOT NULL DEFAULT 0,
  invalid_rows INT NOT NULL DEFAULT 0,
  imported_rows INT NOT NULL DEFAULT 0,
  created_by BIGINT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_import_jobs_client_status ON import_jobs (client_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS import_job_errors (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  import_job_id BIGINT NOT NULL REFERENCES import_jobs(id) ON DELETE CASCADE,
  row_number INT NOT NULL,
  raw_row JSONB NOT NULL,
  error_messages JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_import_job_errors_client_job ON import_job_errors (client_id, import_job_id, row_number);

CREATE TABLE IF NOT EXISTS import_mappings (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  name VARCHAR(150) NOT NULL,
  target_type VARCHAR(30) NOT NULL DEFAULT 'contact' CHECK (target_type IN ('contact', 'pdf_generation')),
  column_mapping JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_import_mappings_client ON import_mappings (client_id, target_type);

CREATE TABLE IF NOT EXISTS contact_custom_history (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  contact_id BIGINT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  previous_data JSONB NOT NULL,
  new_data JSONB NOT NULL,
  changed_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_contact_custom_history_client_contact ON contact_custom_history (client_id, contact_id, created_at DESC);

-- =============================================================================
-- 6. WHATSAPP
-- =============================================================================

CREATE TABLE IF NOT EXISTS whatsapp_accounts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  label VARCHAR(150) NOT NULL,
  phone_number VARCHAR(30),
  provider VARCHAR(40) NOT NULL DEFAULT 'baileys',
  status VARCHAR(30) NOT NULL DEFAULT 'disconnected' CHECK (status IN ('disconnected', 'connecting', 'qr_ready', 'connected', 'banned', 'error')),
  daily_cap INT NOT NULL DEFAULT 250 CHECK (daily_cap >= 0),
  messages_sent_today INT NOT NULL DEFAULT 0 CHECK (messages_sent_today >= 0),
  last_activity_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_accounts_client_status ON whatsapp_accounts (client_id, status, is_active);

CREATE TABLE IF NOT EXISTS whatsapp_sessions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  whatsapp_account_id BIGINT NOT NULL UNIQUE REFERENCES whatsapp_accounts(id) ON DELETE CASCADE,
  encrypted_credentials TEXT,
  encryption_iv VARCHAR(64),
  session_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE whatsapp_sessions IS 'Encrypted Baileys session state. Never exposed in API responses or logs.';
CREATE INDEX IF NOT EXISTS idx_whatsapp_sessions_client ON whatsapp_sessions (client_id, whatsapp_account_id);

CREATE TABLE IF NOT EXISTS whatsapp_account_users (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  whatsapp_account_id BIGINT NOT NULL REFERENCES whatsapp_accounts(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES client_users(id) ON DELETE CASCADE,
  assigned_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, whatsapp_account_id, user_id)
);

CREATE TABLE IF NOT EXISTS message_templates (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  name VARCHAR(150) NOT NULL,
  body TEXT NOT NULL,
  placeholders JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at TIMESTAMPTZ,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_message_templates_client_active ON message_templates (client_id, is_active) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS campaigns (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  whatsapp_account_id BIGINT NOT NULL REFERENCES whatsapp_accounts(id),
  message_template_id BIGINT NOT NULL REFERENCES message_templates(id),
  contact_group_id BIGINT REFERENCES contact_groups(id),
  name VARCHAR(200) NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'paused', 'completed', 'cancelled', 'failed')),
  total_recipients INT NOT NULL DEFAULT 0,
  sent_count INT NOT NULL DEFAULT 0,
  delivered_count INT NOT NULL DEFAULT 0,
  read_count INT NOT NULL DEFAULT 0,
  failed_count INT NOT NULL DEFAULT 0,
  scheduled_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_campaigns_client_status ON campaigns (client_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS campaign_recipients (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  campaign_id BIGINT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  contact_id BIGINT NOT NULL REFERENCES contacts(id),
  mobile_number VARCHAR(30) NOT NULL,
  rendered_message TEXT NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'delivered', 'read', 'failed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, campaign_id, contact_id)
);
CREATE INDEX IF NOT EXISTS idx_campaign_recipients_client_campaign ON campaign_recipients (client_id, campaign_id, status);

CREATE TABLE IF NOT EXISTS messages (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  whatsapp_account_id BIGINT NOT NULL REFERENCES whatsapp_accounts(id),
  campaign_id BIGINT REFERENCES campaigns(id),
  campaign_recipient_id BIGINT REFERENCES campaign_recipients(id),
  contact_id BIGINT NOT NULL REFERENCES contacts(id),
  provider_message_id VARCHAR(150),
  direction VARCHAR(20) NOT NULL DEFAULT 'outbound' CHECK (direction IN ('outbound', 'inbound')),
  content TEXT,
  status VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'delivered', 'read', 'failed', 'cancelled')),
  error_message TEXT,
  sent_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_messages_client_campaign ON messages (client_id, campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_messages_client_contact ON messages (client_id, contact_id, created_at DESC);

CREATE TABLE IF NOT EXISTS message_status_history (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE RESTRICT,
  status VARCHAR(30) NOT NULL,
  provider_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_message_status_history_client_msg ON message_status_history (client_id, message_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS whatsapp_webhooks (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  whatsapp_account_id BIGINT REFERENCES whatsapp_accounts(id),
  event_type VARCHAR(100) NOT NULL,
  payload JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_webhooks_client ON whatsapp_webhooks (client_id, received_at DESC);

CREATE TABLE IF NOT EXISTS sending_queue (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  whatsapp_account_id BIGINT NOT NULL REFERENCES whatsapp_accounts(id),
  job_type VARCHAR(40) NOT NULL CHECK (job_type IN ('campaign_message', 'pdf_delivery')),
  reference_id BIGINT NOT NULL,
  bull_job_id VARCHAR(120),
  status VARCHAR(30) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'failed', 'cancelled')),
  attempts INT NOT NULL DEFAULT 0,
  scheduled_for TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sending_queue_client_status ON sending_queue (client_id, status, scheduled_for);

CREATE TABLE IF NOT EXISTS opt_out_records (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  contact_id BIGINT REFERENCES contacts(id),
  mobile_number VARCHAR(30) NOT NULL,
  source VARCHAR(60) NOT NULL DEFAULT 'manual',
  reason TEXT,
  opted_out_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_opt_out_records_client_mobile ON opt_out_records (client_id, mobile_number);

-- =============================================================================
-- 7. PDF TEMPLATES, MAPPINGS, GENERATION & DELIVERY
-- =============================================================================

CREATE TABLE IF NOT EXISTS pdf_templates (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  name VARCHAR(200) NOT NULL,
  category VARCHAR(100),
  description TEXT,
  page_count INT NOT NULL DEFAULT 1 CHECK (page_count >= 1),
  current_version_id BIGINT,
  status VARCHAR(30) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'deleted')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at TIMESTAMPTZ,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pdf_templates_client_status ON pdf_templates (client_id, status, is_active) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS pdf_template_versions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  pdf_template_id BIGINT NOT NULL REFERENCES pdf_templates(id) ON DELETE RESTRICT,
  version_number INT NOT NULL DEFAULT 1,
  file_storage_id BIGINT NOT NULL REFERENCES file_storage(id),
  page_dimensions JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, pdf_template_id, version_number)
);
CREATE INDEX IF NOT EXISTS idx_pdf_template_versions_client ON pdf_template_versions (client_id, pdf_template_id, is_current);

ALTER TABLE pdf_templates
  DROP CONSTRAINT IF EXISTS fk_pdf_templates_current_version,
  ADD CONSTRAINT fk_pdf_templates_current_version
  FOREIGN KEY (current_version_id) REFERENCES pdf_template_versions(id);

CREATE TABLE IF NOT EXISTS pdf_field_mappings (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  pdf_template_id BIGINT NOT NULL REFERENCES pdf_templates(id) ON DELETE RESTRICT,
  pdf_template_version_id BIGINT NOT NULL REFERENCES pdf_template_versions(id) ON DELETE RESTRICT,
  custom_field_id BIGINT REFERENCES custom_fields(id),
  field_key VARCHAR(100) NOT NULL,
  display_label VARCHAR(150),
  source_mode VARCHAR(30) NOT NULL DEFAULT 'dynamic_field' CHECK (source_mode IN ('dynamic_field', 'manual_entry', 'hybrid')),
  default_manual_value TEXT,
  page_number INT NOT NULL DEFAULT 1 CHECK (page_number >= 1),
  -- Coordinates stored relative to original PDF page width/height (0.0 to 1.0) so zoom never breaks alignment
  x_ratio NUMERIC(10, 6) NOT NULL CHECK (x_ratio >= 0 AND x_ratio <= 1),
  y_ratio NUMERIC(10, 6) NOT NULL CHECK (y_ratio >= 0 AND y_ratio <= 1),
  width_ratio NUMERIC(10, 6) NOT NULL CHECK (width_ratio > 0 AND width_ratio <= 1),
  height_ratio NUMERIC(10, 6) NOT NULL CHECK (height_ratio > 0 AND height_ratio <= 1),
  font_family VARCHAR(100) NOT NULL DEFAULT 'NotoSans',
  font_size NUMERIC(6, 2) NOT NULL DEFAULT 14.00,
  font_color VARCHAR(20) NOT NULL DEFAULT '#111827',
  alignment VARCHAR(20) NOT NULL DEFAULT 'left' CHECK (alignment IN ('left', 'center', 'right')),
  word_wrap BOOLEAN NOT NULL DEFAULT TRUE,
  fit_to_box BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE pdf_field_mappings IS 'Interactive template field placements using normalized PDF ratios (0-1) and supporting dynamic_field, manual_entry, or hybrid slot overrides.';
CREATE INDEX IF NOT EXISTS idx_pdf_field_mappings_client_tpl ON pdf_field_mappings (client_id, pdf_template_id, pdf_template_version_id, page_number);

CREATE TABLE IF NOT EXISTS pdf_template_assets (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  pdf_template_id BIGINT NOT NULL REFERENCES pdf_templates(id) ON DELETE CASCADE,
  asset_type VARCHAR(40) NOT NULL CHECK (asset_type IN ('font', 'image', 'qr_placeholder', 'background')),
  file_storage_id BIGINT NOT NULL REFERENCES file_storage(id),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pdf_template_assets_client ON pdf_template_assets (client_id, pdf_template_id);

CREATE TABLE IF NOT EXISTS pdf_generation_jobs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  pdf_template_id BIGINT NOT NULL REFERENCES pdf_templates(id),
  pdf_template_version_id BIGINT NOT NULL REFERENCES pdf_template_versions(id),
  source_type VARCHAR(30) NOT NULL CHECK (source_type IN ('contact_group', 'excel_import', 'manual_single')),
  contact_group_id BIGINT REFERENCES contact_groups(id),
  import_job_id BIGINT REFERENCES import_jobs(id),
  status VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'partial', 'failed')),
  total_count INT NOT NULL DEFAULT 0,
  completed_count INT NOT NULL DEFAULT 0,
  failed_count INT NOT NULL DEFAULT 0,
  created_by BIGINT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pdf_generation_jobs_client_status ON pdf_generation_jobs (client_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS generated_documents (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  pdf_generation_job_id BIGINT NOT NULL REFERENCES pdf_generation_jobs(id) ON DELETE CASCADE,
  pdf_template_id BIGINT NOT NULL REFERENCES pdf_templates(id),
  contact_id BIGINT REFERENCES contacts(id),
  file_storage_id BIGINT REFERENCES file_storage(id),
  rendered_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'generated', 'failed')),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE generated_documents IS 'Generated PDFs linked directly to contact_id by ID to prevent recipient mismatch.';
CREATE INDEX IF NOT EXISTS idx_generated_documents_client_job ON generated_documents (client_id, pdf_generation_job_id, status);
CREATE INDEX IF NOT EXISTS idx_generated_documents_client_contact ON generated_documents (client_id, contact_id);

CREATE TABLE IF NOT EXISTS document_delivery (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  generated_document_id BIGINT NOT NULL REFERENCES generated_documents(id) ON DELETE RESTRICT,
  contact_id BIGINT NOT NULL REFERENCES contacts(id),
  whatsapp_account_id BIGINT NOT NULL REFERENCES whatsapp_accounts(id),
  recipient_mobile VARCHAR(30) NOT NULL,
  message_id BIGINT REFERENCES messages(id),
  status VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'delivered', 'read', 'failed', 'cancelled')),
  attempts INT NOT NULL DEFAULT 0,
  error_message TEXT,
  sent_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, generated_document_id, contact_id)
);
COMMENT ON TABLE document_delivery IS 'Tracks PDF delivery on WhatsApp; unique constraint on (client_id, generated_document_id, contact_id) blocks duplicate sends.';
CREATE INDEX IF NOT EXISTS idx_document_delivery_client_status ON document_delivery (client_id, status);

-- =============================================================================
-- 8. COMMON LOGS, NOTIFICATIONS, BACKGROUND JOBS
-- =============================================================================

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT REFERENCES clients(id) ON DELETE RESTRICT,
  actor_type VARCHAR(20) NOT NULL CHECK (actor_type IN ('super_admin', 'client_user', 'system')),
  actor_id BIGINT,
  action VARCHAR(120) NOT NULL,
  entity_type VARCHAR(80) NOT NULL,
  entity_id BIGINT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address VARCHAR(64),
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_client_created ON audit_logs (client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs (action, created_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  user_id BIGINT NOT NULL REFERENCES client_users(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  message TEXT NOT NULL,
  type VARCHAR(40) NOT NULL DEFAULT 'info',
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notifications_client_user_read ON notifications (client_id, user_id, is_read);

CREATE TABLE IF NOT EXISTS background_jobs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT REFERENCES clients(id) ON DELETE RESTRICT,
  queue_name VARCHAR(80) NOT NULL,
  bull_job_id VARCHAR(120),
  job_type VARCHAR(80) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(30) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'active', 'completed', 'failed', 'delayed')),
  progress_percent INT NOT NULL DEFAULT 0 CHECK (progress_percent >= 0 AND progress_percent <= 100),
  error_message TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_background_jobs_client_status ON background_jobs (client_id, queue_name, status);

CREATE TABLE IF NOT EXISTS api_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT REFERENCES clients(id) ON DELETE RESTRICT,
  actor_type VARCHAR(20),
  actor_id BIGINT,
  method VARCHAR(10) NOT NULL,
  path TEXT NOT NULL,
  status_code INT NOT NULL,
  duration_ms INT NOT NULL,
  ip_address VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_api_logs_client_created ON api_logs (client_id, created_at DESC);

-- =============================================================================
-- 9. VERSIONS AND WHAT'S NEW
-- =============================================================================

CREATE TABLE IF NOT EXISTS app_releases (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  version VARCHAR(40) NOT NULL UNIQUE,
  release_date DATE NOT NULL DEFAULT CURRENT_DATE,
  title VARCHAR(200) NOT NULL,
  notes_markdown TEXT NOT NULL,
  highlights JSONB NOT NULL DEFAULT '[]'::jsonb,
  image_file_id BIGINT REFERENCES file_storage(id),
  module_key VARCHAR(64),
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unpublished')),
  published_at TIMESTAMPTZ,
  created_by BIGINT REFERENCES system_admins(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_app_releases_status_published ON app_releases (status, published_at DESC);

CREATE TABLE IF NOT EXISTS release_targets (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  release_id BIGINT NOT NULL REFERENCES app_releases(id) ON DELETE CASCADE,
  target_type VARCHAR(30) NOT NULL CHECK (target_type IN ('all_clients', 'client', 'role')),
  client_id BIGINT REFERENCES clients(id) ON DELETE CASCADE,
  role_name VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_release_targets_release ON release_targets (release_id, target_type, client_id);

CREATE TABLE IF NOT EXISTS user_release_views (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  release_id BIGINT NOT NULL REFERENCES app_releases(id) ON DELETE CASCADE,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  user_id BIGINT NOT NULL REFERENCES client_users(id) ON DELETE CASCADE,
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (release_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_user_release_views_client_user ON user_release_views (client_id, user_id);

INSERT INTO schema_migrations (version, description)
VALUES ('001_initial_schema', 'Initial 51-table multi-tenant PostgreSQL schema covering all 8 assignment areas')
ON CONFLICT (version) DO NOTHING;

COMMIT;
