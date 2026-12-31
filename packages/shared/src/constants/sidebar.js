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
