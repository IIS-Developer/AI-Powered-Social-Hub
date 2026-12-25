-- 1. Website-wide Error Logs (Item 6)
CREATE TABLE IF NOT EXISTS error_logs (
  id BIGSERIAL PRIMARY KEY,
  error_id VARCHAR(32) UNIQUE NOT NULL,
  error_name VARCHAR(120) NOT NULL,
  error_type VARCHAR(32) NOT NULL
    CHECK (error_type IN ('frontend', 'backend', 'worker', 'whatsapp', 'database')),
  severity VARCHAR(16) NOT NULL DEFAULT 'error'
    CHECK (severity IN ('warning', 'error', 'critical')),
  message TEXT NOT NULL,
  stack_trace TEXT NULL,
  source_path VARCHAR(255) NULL,
  http_status INT NULL,
  actor_role VARCHAR(32) NULL,
  actor_id BIGINT NULL,
  actor_name VARCHAR(120) NULL,
  actor_email VARCHAR(160) NULL,
  client_id BIGINT NULL REFERENCES clients(id) ON DELETE SET NULL,
  client_name VARCHAR(160) NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_error_logs_created
  ON error_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_error_logs_type_client
  ON error_logs (error_type, client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_error_logs_actor
  ON error_logs (actor_role, actor_id, created_at DESC);

-- 2. WhatsApp Verification Cache on Contacts (Item 9)
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS whatsapp_status VARCHAR(20) NOT NULL DEFAULT 'unknown'
    CHECK (whatsapp_status IN ('unknown', 'on_whatsapp', 'not_on_whatsapp')),
  ADD COLUMN IF NOT EXISTS whatsapp_checked_at TIMESTAMPTZ NULL;
CREATE INDEX IF NOT EXISTS idx_contacts_client_wa_status
  ON contacts (client_id, whatsapp_status);
