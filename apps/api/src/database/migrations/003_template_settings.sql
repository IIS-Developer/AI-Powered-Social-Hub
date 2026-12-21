-- 003_template_settings.sql
-- Message Templates: support platform premade templates (client_id IS NULL)
-- alongside workspace custom templates with optional source tracking.

ALTER TABLE message_templates
  ALTER COLUMN client_id DROP NOT NULL;

ALTER TABLE message_templates
  ADD COLUMN IF NOT EXISTS is_premade BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE message_templates
  ADD COLUMN IF NOT EXISTS source_template_id BIGINT REFERENCES message_templates(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_message_templates_premade
  ON message_templates (is_active)
  WHERE is_premade = TRUE AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_message_templates_source
  ON message_templates (source_template_id)
  WHERE source_template_id IS NOT NULL;
