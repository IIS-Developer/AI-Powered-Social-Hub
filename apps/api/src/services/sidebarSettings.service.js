import { resolveSidebarConfig, resolveSidebarLabels, SIDEBAR_KEYS } from '@social-hub/shared';
import { query } from '../config/db.js';

let schemaReadyPromise = null;

/**
 * Ensures platform_sidebar_settings and clients.sidebar_config exist in
 * environments (such as Vercel Fluid Compute) where a deployment may boot
 * before `npm run db:migrate` is run against the remote database.
 */
export async function ensureSidebarSchema() {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await query(`
        CREATE TABLE IF NOT EXISTS platform_sidebar_settings (
          id SERIAL PRIMARY KEY,
          slug VARCHAR(64) NOT NULL UNIQUE DEFAULT 'default',
          sidebar_config JSONB NOT NULL DEFAULT '{}'::jsonb,
          updated_by BIGINT NULL REFERENCES system_admins(id) ON DELETE SET NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await query(`
        INSERT INTO platform_sidebar_settings (slug, sidebar_config)
        VALUES ('default', '{}'::jsonb)
        ON CONFLICT (slug) DO NOTHING
      `);
      await query(`
        ALTER TABLE clients
        ADD COLUMN IF NOT EXISTS sidebar_config JSONB NOT NULL DEFAULT '{}'::jsonb
      `);
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  return schemaReadyPromise;
}

function sanitizeLabelsObject(rawLabels) {
  if (!rawLabels || typeof rawLabels !== 'object' || Array.isArray(rawLabels)) return {};
  const clean = {};
  for (const key of SIDEBAR_KEYS) {
    if (typeof rawLabels[key] === 'string') {
      const trimmed = rawLabels[key].trim().slice(0, 60);
      if (trimmed) {
        clean[key] = trimmed;
      }
    }
  }
  return clean;
}

function sanitizeConfigObject(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const clean = {};
  for (const key of SIDEBAR_KEYS) {
    if (typeof raw[key] === 'boolean') {
      clean[key] = raw[key];
    }
  }
  const cleanLabels = sanitizeLabelsObject(raw.labels);
  if (Object.keys(cleanLabels).length > 0) {
    clean.labels = cleanLabels;
  }
  return clean;
}

export function buildStoredSidebarPayload(visibilityConfig = {}, labelsConfig = {}) {
  const payload = {};
  for (const key of SIDEBAR_KEYS) {
    if (typeof visibilityConfig?.[key] === 'boolean') {
      payload[key] = visibilityConfig[key];
    }
  }
  const cleanLabels = sanitizeLabelsObject(labelsConfig);
  if (Object.keys(cleanLabels).length > 0) {
    payload.labels = cleanLabels;
  }
  return payload;
}

export async function getGlobalSidebarConfig() {
  await ensureSidebarSchema();
  const res = await query(
    `SELECT sidebar_config FROM platform_sidebar_settings WHERE slug = 'default' LIMIT 1`
  );
  return sanitizeConfigObject(res.rows[0]?.sidebar_config);
}

export async function getEffectiveSidebarBundleForClient(clientId, preloadedOrgConfig = undefined) {
  const globalConfig = await getGlobalSidebarConfig();
  let orgOverride = {};
  if (preloadedOrgConfig !== undefined) {
    orgOverride = sanitizeConfigObject(preloadedOrgConfig);
  } else if (clientId) {
    const clientRes = await query(
      `SELECT sidebar_config FROM clients WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [clientId]
    );
    orgOverride = sanitizeConfigObject(clientRes.rows[0]?.sidebar_config);
  }
  return {
    sidebarConfig: resolveSidebarConfig(globalConfig, orgOverride),
    sidebarLabels: resolveSidebarLabels(globalConfig, orgOverride),
  };
}

export async function getEffectiveSidebarConfigForClient(clientId, preloadedOrgConfig = undefined) {
  const { sidebarConfig } = await getEffectiveSidebarBundleForClient(clientId, preloadedOrgConfig);
  return sidebarConfig;
}

export { sanitizeConfigObject, sanitizeLabelsObject };
