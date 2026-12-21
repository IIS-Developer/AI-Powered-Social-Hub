import { query } from '../../config/db.js';
import { AppError } from '../../utils/appError.js';

/**
 * Shared WhatsApp sender-scope helpers.
 *
 * Scope rule (single source of truth):
 *  - tenant users (client_admin / client_staff) may only use accounts where
 *    client_id = their tenant.
 *  - super_admin may additionally use platform-owned connectors (client_id IS NULL).
 */

export const WHATSAPP_SENDER_SCOPE_SQL = `id = $1 AND is_active = TRUE
  AND (client_id IS NOT DISTINCT FROM $2 OR ($3::boolean AND client_id IS NULL))`;

/** True when the actor role may use platform-owned (client_id IS NULL) senders. */
export function canUsePlatformWhatsapp(role) {
  return role === 'super_admin';
}

/**
 * Client staff may only send via WhatsApp accounts explicitly assigned to them
 * (whatsapp_account_users). No-op for other roles.
 */
export async function assertStaffWhatsappAccountAccess({ tenantId, userId, role, whatsappAccountId, db = null }) {
  if (role !== 'client_staff') return;
  const exec = db && typeof db.query === 'function' ? db.query.bind(db) : query;
  const res = await exec(
    `SELECT 1 FROM whatsapp_account_users
     WHERE client_id = $1 AND whatsapp_account_id = $2 AND user_id = $3`,
    [tenantId, Number(whatsappAccountId), userId]
  );
  if (res.rowCount === 0) {
    throw new AppError('This WhatsApp account is not assigned to you.', {
      statusCode: 403,
      code: 'WHATSAPP_NOT_ASSIGNED',
    });
  }
}
