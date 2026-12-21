import { query } from '../config/db.js';
import { PERMISSIONS, normalizeBundledPermissions } from '@social-hub/shared';
import {
  invalidateAuthContextClient as _invalidateClient,
  invalidateAuthContextUser as _invalidateUser,
} from './authContextCache.js';

// Re-export cache helpers for backwards-compatible imports.
export {
  invalidateAuthContextUser,
  invalidateAuthContextClient,
} from './authContextCache.js';

export function invalidateAuthContext({ userId = null, actorType = 'client_user', clientId = null } = {}) {
  if (clientId !== null && clientId !== undefined) {
    _invalidateClient(clientId);
    return;
  }
  if (userId) {
    _invalidateUser(userId, actorType);
  }
}

const ALL_PERMISSION_CODES = Object.values(PERMISSIONS);

/**
 * Resolve effective permission codes for a client user using standard RBAC:
 *
 *   effective = (rolePermissions ∪ allowOverrides) − denyOverrides
 *
 *  - client_admin → every catalog permission (roles/overrides irrelevant).
 *  - client_staff → permissions granted by assigned active roles, plus any
 *    explicit `allow` overrides, minus explicit `deny` overrides.
 *
 * Super admins are handled separately by callers (full access).
 */
export async function loadUserPermissions(clientId, userId, userType) {
  if (userType === 'client_admin') {
    const overridesRes = await query(
      `SELECT p.code, upo.effect
       FROM user_permission_overrides upo
       JOIN permissions p ON p.id = upo.permission_id
       WHERE upo.client_id = $1 AND upo.user_id = $2`,
      [clientId, userId]
    );
    const overrides = {};
    const deniedSet = new Set();
    for (const row of overridesRes.rows) {
      overrides[row.code] = row.effect;
      if (row.effect === 'deny') deniedSet.add(row.code);
    }
    const effective = ALL_PERMISSION_CODES.filter((code) => !deniedSet.has(code));
    const denied = ALL_PERMISSION_CODES.filter((code) => deniedSet.has(code));
    return {
      permissions: effective,
      allowed: effective,
      denied,
      overrides,
      rolePermissions: ALL_PERMISSION_CODES,
    };
  }

  const [rolesRes, overridesRes] = await Promise.all([
    query(
      `SELECT DISTINCT p.code
       FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id AND r.is_active = TRUE
       JOIN role_permissions rp ON rp.role_id = r.id
       JOIN permissions p ON p.id = rp.permission_id
       WHERE ur.client_id = $1 AND ur.user_id = $2`,
      [clientId, userId]
    ),
    query(
      `SELECT p.code, upo.effect
       FROM user_permission_overrides upo
       JOIN permissions p ON p.id = upo.permission_id
       WHERE upo.client_id = $1 AND upo.user_id = $2`,
      [clientId, userId]
    ),
  ]);

  const rolePermissions = rolesRes.rows.map((r) => r.code);

  const overrides = {};
  const allowSet = new Set(rolePermissions);
  for (const row of overridesRes.rows) {
    overrides[row.code] = row.effect;
    if (row.effect === 'allow') allowSet.add(row.code);
    else allowSet.delete(row.code);
  }

  // WhatsApp QR connect/reconnect is available to all accounts unless explicitly
  // denied in user_permission_overrides (subject to workspace module toggle).
  if (overrides[PERMISSIONS.WHATSAPP_VIEW] !== 'deny') allowSet.add(PERMISSIONS.WHATSAPP_VIEW);
  if (overrides[PERMISSIONS.WHATSAPP_ADD] !== 'deny') allowSet.add(PERMISSIONS.WHATSAPP_ADD);
  if (overrides[PERMISSIONS.WHATSAPP_EDIT] !== 'deny') allowSet.add(PERMISSIONS.WHATSAPP_EDIT);

  const allowed = normalizeBundledPermissions(
    ALL_PERMISSION_CODES.filter((code) => allowSet.has(code))
  );
  const allowedNormalizedSet = new Set(allowed);
  const denied = ALL_PERMISSION_CODES.filter((code) => !allowedNormalizedSet.has(code));

  return { permissions: allowed, allowed, denied, overrides, rolePermissions };
}
