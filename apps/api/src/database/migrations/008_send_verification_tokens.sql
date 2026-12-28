-- 008_send_verification_tokens.sql
-- Step-Up Authentication (Send Verification) token storage and audit_logs lockout index.

CREATE TABLE IF NOT EXISTS send_verification_tokens (
  id BIGSERIAL PRIMARY KEY,
  jti UUID NOT NULL UNIQUE,
  actor_type VARCHAR(20) NOT NULL CHECK (actor_type IN ('super_admin', 'client_user')),
  user_id BIGINT NOT NULL,
  client_id BIGINT NULL REFERENCES clients(id) ON DELETE CASCADE,
  session_id BIGINT NOT NULL,
  whatsapp_account_id BIGINT NOT NULL,
  purpose VARCHAR(40) NOT NULL CHECK (
    purpose IN (
      'campaign_send',
      'campaign_from_excel',
      'campaign_retry',
      'campaign_resume',
      'campaign_schedule',
      'campaign_reschedule',
      'pdf_delivery_send',
      'pdf_delivery_retry',
      'pdf_delivery_reschedule'
    )
  ),
  target_id BIGINT NULL,
  target_scope VARCHAR(64) NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_send_verify_tokens_unused_jti
  ON send_verification_tokens (jti)
  WHERE used_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_send_verify_tokens_actor_created
  ON send_verification_tokens (actor_type, user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_send_verify_tokens_expires
  ON send_verification_tokens (expires_at);

CREATE INDEX IF NOT EXISTS idx_audit_logs_send_verify_failed
  ON audit_logs (actor_type, actor_id, created_at DESC)
  WHERE action = 'SEND_VERIFY_FAILED';
