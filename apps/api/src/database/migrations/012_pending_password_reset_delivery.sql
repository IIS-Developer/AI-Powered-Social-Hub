-- Queue password reset links temporarily until the client's WhatsApp connects (with expiry)
ALTER TABLE password_reset_tokens
  ADD COLUMN IF NOT EXISTS pending_delivery BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS pending_reset_url TEXT NULL,
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_pending
  ON password_reset_tokens (client_id, pending_delivery, expires_at)
  WHERE pending_delivery = TRUE;
