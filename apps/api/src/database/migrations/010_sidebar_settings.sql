-- Super Admin Sidebar Access Editor: Global default + per-organization overrides
CREATE TABLE IF NOT EXISTS platform_sidebar_settings (
  id SERIAL PRIMARY KEY,
  slug VARCHAR(64) NOT NULL UNIQUE DEFAULT 'default',
  sidebar_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by BIGINT NULL REFERENCES system_admins(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO platform_sidebar_settings (slug, sidebar_config)
VALUES ('default', '{}'::jsonb)
ON CONFLICT (slug) DO NOTHING;

ALTER TABLE clients
ADD COLUMN IF NOT EXISTS sidebar_config JSONB NOT NULL DEFAULT '{}'::jsonb;
