-- 002_seed_premade_templates.sql
-- Platform-owned premade WhatsApp message templates (client_id IS NULL).
-- Workspaces clone/customize these into their own templates; they are never mutated.

BEGIN;

INSERT INTO message_templates (client_id, name, body, placeholders, is_active, is_premade, created_by)
SELECT NULL, v.name, v.body, v.placeholders::jsonb, TRUE, TRUE, NULL
FROM (VALUES
  (
    'Birthday Greeting',
    'Happy Birthday, {full_name}! Wishing you a wonderful year ahead filled with health and happiness.',
    '["full_name"]'
  ),
  (
    'Event / Outreach Notice',
    'Hello {full_name}, you are invited to our upcoming event. Please check the details or reply if you need assistance.',
    '["full_name"]'
  ),
  (
    'Wedding / Celebration Invitation',
    'Dear {full_name}, we warmly invite you to celebrate with us! Please find your personalized invitation attached.',
    '["full_name"]'
  ),
  (
    'Document / Receipt Notice',
    'Hello {full_name}, your personalized document is ready. Please check the attached PDF for details.',
    '["full_name"]'
  )
) AS v(name, body, placeholders)
WHERE NOT EXISTS (
  SELECT 1 FROM message_templates mt
  WHERE mt.is_premade = TRUE AND mt.client_id IS NULL AND mt.name = v.name AND mt.deleted_at IS NULL
);

COMMIT;
