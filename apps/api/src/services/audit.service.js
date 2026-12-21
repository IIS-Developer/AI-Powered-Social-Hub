import { query } from '../config/db.js';

/**
 * Persist an immutable security/activity audit log entry.
 * Failures are logged internally so audit persistence never leaks raw DB errors.
 */
export async function recordAuditLog({
  clientId = null,
  actorType = 'system',
  actorId = null,
  action,
  entityType,
  entityId = null,
  metadata = {},
  req = null,
}) {
  try {
    const forwarded = req?.headers?.['x-forwarded-for'];
    const rawIp = (typeof forwarded === 'string' ? forwarded.split(',')[0] : null) || req?.ip || null;
    const ipAddress = rawIp ? String(rawIp).trim().replace(/^::ffff:/, '') : null;
    const userAgent = req ? req.get?.('user-agent') || null : null;

    await query(
      `INSERT INTO audit_logs (client_id, actor_type, actor_id, action, entity_type, entity_id, metadata, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
      [
        clientId,
        actorType,
        actorId,
        action,
        entityType,
        entityId,
        JSON.stringify(metadata || {}),
        ipAddress,
        userAgent,
      ]
    );
  } catch (err) {
    console.error('[AuditLog Write Warning]', err.message);
  }
}
