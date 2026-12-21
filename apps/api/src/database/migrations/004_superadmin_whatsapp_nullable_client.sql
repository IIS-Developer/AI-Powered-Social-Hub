-- 004_superadmin_whatsapp_nullable_client.sql
-- Allow platform-owned Super Admin WhatsApp connectors (client_id IS NULL).

BEGIN;

ALTER TABLE whatsapp_accounts ALTER COLUMN client_id DROP NOT NULL;
ALTER TABLE whatsapp_sessions ALTER COLUMN client_id DROP NOT NULL;

COMMIT;
