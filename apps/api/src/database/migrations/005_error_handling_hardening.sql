BEGIN;

-- 1. Job & campaign failure_reason columns for safe, user-facing failure reporting
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS failure_reason TEXT;
ALTER TABLE pdf_generation_jobs ADD COLUMN IF NOT EXISTS failure_reason TEXT;

-- 2. Extend whatsapp_accounts.status CHECK constraint for qr_expired and needs_reconnect
ALTER TABLE whatsapp_accounts DROP CONSTRAINT IF EXISTS whatsapp_accounts_status_check;
ALTER TABLE whatsapp_accounts
  ADD CONSTRAINT whatsapp_accounts_status_check
  CHECK (status IN ('disconnected', 'connecting', 'qr_ready', 'qr_expired', 'connected', 'needs_reconnect', 'banned', 'error'));

-- 3. In-house client error logs (replaces external Sentry)
CREATE TABLE IF NOT EXISTS client_error_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id BIGINT REFERENCES clients(id) ON DELETE SET NULL,
  actor_type VARCHAR(20),
  actor_id BIGINT,
  name VARCHAR(120) NOT NULL DEFAULT 'Error',
  message VARCHAR(500) NOT NULL,
  route VARCHAR(255) NOT NULL DEFAULT '/',
  request_id VARCHAR(64),
  component_stack TEXT,
  app_version VARCHAR(64),
  fingerprint VARCHAR(64) NOT NULL,
  occurrence_count INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_error_logs_created ON client_error_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_client_error_logs_fingerprint ON client_error_logs (fingerprint, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_client_error_logs_client_created ON client_error_logs (client_id, created_at DESC);

COMMIT;
