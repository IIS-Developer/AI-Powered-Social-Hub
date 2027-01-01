-- One-time reset link (no expiry timer) + 6-digit OTP verification
ALTER TABLE password_reset_tokens
  ALTER COLUMN expires_at DROP NOT NULL;

ALTER TABLE password_reset_tokens
  ADD COLUMN IF NOT EXISTS superseded_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS locked_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS failed_otp_attempts INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_otp_sent_at TIMESTAMPTZ NULL;

CREATE TABLE IF NOT EXISTS password_reset_otps (
  id BIGSERIAL PRIMARY KEY,
  token_id BIGINT NOT NULL REFERENCES password_reset_tokens(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES client_users(id) ON DELETE CASCADE,
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  channel VARCHAR(20) NOT NULL,
  otp_hash VARCHAR(64) NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 5,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NULL,
  invalidated_at TIMESTAMPTZ NULL,
  send_status VARCHAR(24) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_otps_token
  ON password_reset_otps (token_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_password_reset_otps_expires
  ON password_reset_otps (expires_at);

CREATE INDEX IF NOT EXISTS idx_password_reset_otps_client
  ON password_reset_otps (client_id, created_at DESC);
