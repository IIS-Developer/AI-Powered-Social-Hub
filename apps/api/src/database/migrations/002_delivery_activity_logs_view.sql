-- Migration 002: Unified Delivery Activity Logs view & performance indexes
-- Ensures Reports -> Delivery Logs works on fresh deployments without missing-relation errors.

CREATE INDEX IF NOT EXISTS idx_document_delivery_client_status
  ON document_delivery (client_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_messages_client_status
  ON messages (client_id, status, created_at DESC);

CREATE OR REPLACE VIEW delivery_activity_logs AS
SELECT
  ('pdf-' || dd.id) AS log_id,
  dd.client_id,
  'pdf'::text AS delivery_type,
  COALESCE(ct.full_name, dd.recipient_mobile) AS recipient_name,
  dd.recipient_mobile,
  wa.label AS sender_label,
  fs.original_filename AS item_summary,
  dd.status::text AS status,
  dd.error_message,
  COALESCE(dd.sent_at, dd.created_at) AS event_at
FROM document_delivery dd
LEFT JOIN contacts ct ON ct.id = dd.contact_id
LEFT JOIN whatsapp_accounts wa ON wa.id = dd.whatsapp_account_id
LEFT JOIN generated_documents gd ON gd.id = dd.generated_document_id
LEFT JOIN file_storage fs ON fs.id = gd.file_storage_id
UNION ALL
SELECT
  ('msg-' || m.id) AS log_id,
  m.client_id,
  'message'::text AS delivery_type,
  COALESCE(ct.full_name, ct.mobile_number, 'Unknown') AS recipient_name,
  COALESCE(ct.mobile_number, '') AS recipient_mobile,
  wa.label AS sender_label,
  m.content AS item_summary,
  m.status::text AS status,
  m.error_message,
  COALESCE(m.sent_at, m.created_at) AS event_at
FROM messages m
LEFT JOIN contacts ct ON ct.id = m.contact_id
LEFT JOIN whatsapp_accounts wa ON wa.id = m.whatsapp_account_id
WHERE NOT EXISTS (
  SELECT 1 FROM document_delivery dd WHERE dd.message_id = m.id
);
