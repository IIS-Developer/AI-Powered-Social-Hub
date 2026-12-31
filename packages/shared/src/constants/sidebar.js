export const SIDEBAR_KEYS = Object.freeze([
  'dashboard',
  'contacts',
  'users',
  'dynamic_fields',
  'whatsapp',
  'campaigns',
  'template_studio',
  'reports',
  'settings',
]);

export const SIDEBAR_KEY_SET = new Set(SIDEBAR_KEYS);

export const DEFAULT_SIDEBAR_LABELS = Object.freeze({
  dashboard: 'Overview',
  contacts: 'Contacts & Groups',
  users: 'Team & Permissions',
  dynamic_fields: 'Custom Fields',
  whatsapp: 'WhatsApp',
  campaigns: 'Message Campaigns',
  template_studio: 'Template Studio',
  reports: 'Reports',
  settings: 'Settings',
});

/**
 * Resolves effective sidebar visibility for a client organization.
 * Precedence per key:
 *   1. orgOverride[key] (if explicitly boolean)
 *   2. globalConfig[key] (if explicitly boolean)
 *   3. true (visible by default)
 */
export function resolveSidebarConfig(globalConfig = {}, orgOverride = {}) {
  const g = globalConfig && typeof globalConfig === 'object' ? globalConfig : {};
  const o = orgOverride && typeof orgOverride === 'object' ? orgOverride : {};
  const resolved = {};

  for (const key of SIDEBAR_KEYS) {
    if (typeof o[key] === 'boolean') {
      resolved[key] = o[key];
    } else if (typeof g[key] === 'boolean') {
      resolved[key] = g[key];
    } else {
      resolved[key] = true;
    }
  }

  return resolved;
}

/**
 * Resolves effective sidebar display labels for a client organization.
 * Precedence per key:
 *   1. orgOverride.labels[key] (if non-empty string)
 *   2. globalConfig.labels[key] (if non-empty string)
 *   3. DEFAULT_SIDEBAR_LABELS[key]
 */
export function resolveSidebarLabels(globalConfig = {}, orgOverride = {}) {
  const gLabels = globalConfig?.labels && typeof globalConfig.labels === 'object' ? globalConfig.labels : {};
  const oLabels = orgOverride?.labels && typeof orgOverride.labels === 'object' ? orgOverride.labels : {};
  const resolved = {};

  for (const key of SIDEBAR_KEYS) {
    const orgVal = typeof oLabels[key] === 'string' ? oLabels[key].trim() : '';
    const globalVal = typeof gLabels[key] === 'string' ? gLabels[key].trim() : '';
    resolved[key] = orgVal || globalVal || DEFAULT_SIDEBAR_LABELS[key] || key;
  }

  return resolved;
}
