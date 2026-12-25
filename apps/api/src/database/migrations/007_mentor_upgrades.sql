-- Consolidated Mentor Upgrades Migration (Items 4, 5, 8)
-- Note: error_logs and contacts.whatsapp_status are in 006_batch2_error_logs_and_whatsapp_status.sql

-- 1. Scheduling & Rich Media on Campaigns (Items 4 & 5)
ALTER TABLE campaigns
  ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS bullmq_job_id VARCHAR(120) NULL,
  ADD COLUMN IF NOT EXISTS media_type VARCHAR(16) NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS media_url TEXT NULL,
  ADD COLUMN IF NOT EXISTS media_mime VARCHAR(80) NULL,
  ADD COLUMN IF NOT EXISTS media_filename VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS media_duration_sec NUMERIC(6,2) NULL;

DO $$
DECLARE
  c_name text;
BEGIN
  SELECT conname INTO c_name
  FROM pg_constraint
  WHERE conrelid = 'campaigns'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%status%'
    AND pg_get_constraintdef(oid) ILIKE '%pending%';
  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE campaigns DROP CONSTRAINT %I', c_name);
  END IF;
  ALTER TABLE campaigns
    ADD CONSTRAINT campaigns_status_check
    CHECK (status IN ('pending', 'scheduled', 'processing', 'paused', 'completed', 'cancelled', 'failed'));
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE campaigns
    ADD CONSTRAINT campaigns_media_type_check
    CHECK (media_type IN ('none', 'image', 'video', 'audio'));
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;

-- 2. Scheduling on Document Delivery (Item 4)
ALTER TABLE document_delivery
  ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS bullmq_job_id VARCHAR(120) NULL;

DO $$
DECLARE
  c_name text;
BEGIN
  SELECT conname INTO c_name
  FROM pg_constraint
  WHERE conrelid = 'document_delivery'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%status%'
    AND pg_get_constraintdef(oid) ILIKE '%pending%';
  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE document_delivery DROP CONSTRAINT %I', c_name);
  END IF;
  ALTER TABLE document_delivery
    ADD CONSTRAINT document_delivery_status_check
    CHECK (status IN ('pending', 'scheduled', 'processing', 'sent', 'delivered', 'read', 'failed', 'cancelled'));
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;

-- 3. Multi-Language Template Storage (Item 8)
ALTER TABLE message_templates
  ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
