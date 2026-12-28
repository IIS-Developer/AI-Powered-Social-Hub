import { query } from '../config/db.js';
import { env } from '../config/env.js';
import { verifySendVerifyToken } from '../modules/auth/sendVerifyToken.service.js';
import { AppError } from '../utils/appError.js';

export async function assertSendVerified(
  req,
  expectedPurpose,
  { targetId = null, whatsappAccountId = null, targetScope = null } = {}
) {
  if (!env.requireSendVerification) {
    return;
  }

  const rawToken = String(req.headers?.['x-send-verify-token'] || '').trim();
  if (!rawToken) {
    throw new AppError('Please verify your password before sending.', {
      statusCode: 403,
      code: 'SEND_VERIFY_TOKEN_REQUIRED',
    });
  }

  let decoded;
  try {
    decoded = verifySendVerifyToken(rawToken);
  } catch {
    throw new AppError('Send verification expired or invalid. Please verify again.', {
      statusCode: 403,
      code: 'SEND_VERIFY_TOKEN_INVALID',
    });
  }

  const jti = decoded?.jti ? String(decoded.jti) : '';
  if (
    !jti ||
    Number(decoded.sub) !== Number(req.auth?.userId) ||
    decoded.actorType !== req.auth?.actorType ||
    (decoded.clientId ?? null) !== (req.tenantId ?? null) ||
    Number(decoded.sessionId) !== Number(req.auth?.sessionId) ||
    decoded.purpose !== expectedPurpose ||
    (whatsappAccountId !== null &&
      whatsappAccountId !== undefined &&
      Number(decoded.whatsappAccountId) !== Number(whatsappAccountId)) ||
    (targetId !== null &&
      targetId !== undefined &&
      Number(decoded.targetId) !== Number(targetId)) ||
    (targetScope !== null &&
      targetScope !== undefined &&
      decoded.targetScope !== targetScope)
  ) {
    throw new AppError('Send verification does not match this action. Please verify again.', {
      statusCode: 403,
      code: 'SEND_VERIFY_TOKEN_INVALID',
    });
  }

  const consumeRes = await query(
    `UPDATE send_verification_tokens
     SET used_at = NOW()
     WHERE jti = $1
       AND used_at IS NULL
       AND expires_at > NOW()
       AND actor_type = $2
       AND user_id = $3
       AND session_id = $4
       AND purpose = $5
       AND client_id IS NOT DISTINCT FROM $6
       AND whatsapp_account_id = $7
       AND ($8::bigint IS NULL OR target_id = $8::bigint)
       AND ($9::varchar IS NULL OR target_scope = $9::varchar)
     RETURNING id`,
    [
      jti,
      req.auth.actorType,
      req.auth.userId,
      req.auth.sessionId,
      expectedPurpose,
      req.tenantId ?? null,
      Number(decoded.whatsappAccountId),
      targetId !== null && targetId !== undefined ? Number(targetId) : null,
      targetScope ?? null,
    ]
  );

  if (consumeRes.rowCount === 0) {
    throw new AppError('Send verification expired or already used. Please verify again.', {
      statusCode: 403,
      code: 'SEND_VERIFY_TOKEN_INVALID',
    });
  }
}

/**
 * Enforces single-use step-up send verification when REQUIRE_SEND_VERIFICATION=true.
 * Must run AFTER auth, tenant, module, permission, limit, validation, and idempotency replay.
 */
export function enforceSendVerification(purposeOrResolver, resolvers = {}) {
  return async (req, _res, next) => {
    try {
      if (!env.requireSendVerification) {
        return next();
      }
      if (typeof resolvers.shouldEnforce === 'function') {
        const active = await resolvers.shouldEnforce(req);
        if (!active) return next();
      }

      const expectedPurpose =
        typeof purposeOrResolver === 'function' ? await purposeOrResolver(req) : purposeOrResolver;
      const targetId =
        typeof resolvers.getTargetId === 'function' ? await resolvers.getTargetId(req) : null;
      const whatsappAccountId =
        typeof resolvers.getWhatsappAccountId === 'function' ? await resolvers.getWhatsappAccountId(req) : null;
      const targetScope =
        typeof resolvers.getTargetScope === 'function' ? await resolvers.getTargetScope(req) : null;

      await assertSendVerified(req, expectedPurpose, { targetId, whatsappAccountId, targetScope });
      return next();
    } catch (err) {
      return next(err);
    }
  };
}
