import crypto from 'node:crypto';
import express, { Router } from 'express';
import { z } from 'zod';
import { query } from '../../config/db.js';
import { createRateLimiter } from '../../middlewares/rateLimit.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { parseCookies, verifyAccessToken } from '../../utils/jwt.js';
import { recordErrorLog } from '../../services/errorLog.service.js';

const router = Router();

const clientErrorSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  name: z.string().trim().min(1).max(120).default('Error'),
  route: z.string().trim().min(1).max(1000).default('/'),
  requestId: z.string().trim().max(64).optional(),
  componentStack: z.string().max(8000).optional(),
  appVersion: z.string().trim().max(64).optional(),
});

function sanitizeText(raw, maxLen) {
  if (!raw) return '';
  let s = String(raw);
  // Strip query strings from URLs/routes
  s = s.replace(/\?[^\s"'`<>)}\]]+/g, '');
  // Strip Bearer tokens & JWTs
  s = s.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');
  s = s.replace(/\b(password|secret|verificationToken|x-send-verify-token|token|api_?key)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]');
  s = s.replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[REDACTED_TOKEN]');
  // Strip phone-like digit sequences (8+ digits with optional separators)
  s = s.replace(/\+?\d[\d\s-]{7,}\d/g, '[REDACTED_PHONE]');
  return s.trim().slice(0, maxLen);
}

function tryResolveOptionalAuth(req) {
  try {
    const authHeader = req.headers?.authorization;
    const cookies = parseCookies(req.headers?.cookie || '');
    const token =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : cookies.sh_client_access_token || cookies.sh_admin_access_token || cookies.sh_access_token || null;
    if (!token) return null;
    const decoded = verifyAccessToken(token);
      return {
      userId: Number(decoded.sub) || null,
      actorType: decoded.actorType || null,
      role: decoded.role || decoded.actorType || null,
      clientId: decoded.clientId ? Number(decoded.clientId) : null,
    };
  } catch {
    return null;
  }
}

const clientErrorsLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  bypassInTest: false,
  message: 'Too many error reports. Please wait a moment.',
  keyGenerator: (req) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const optAuth = tryResolveOptionalAuth(req);
    return `${ip}:${optAuth?.userId || 'anon'}`;
  },
});

/**
 * @openapi
 * /client-errors:
 *   post:
 *     tags: [Diagnostics]
 *     summary: Report a sanitized frontend error (in-house replacement for Sentry)
 *     responses:
 *       201:
 *         description: Error report recorded
 */
router.post(
  '/',
  clientErrorsLimiter,
  express.json({ limit: '4kb' }),
  validate({ body: clientErrorSchema }),
  async (req, res, next) => {
    try {
      const payload = clientErrorSchema.parse(req.body || {});
      const optAuth = tryResolveOptionalAuth(req);

      const cleanName = sanitizeText(payload.name, 120) || 'Error';
      const cleanMessage = sanitizeText(payload.message, 500) || 'Unknown client error';
      const cleanRoute = sanitizeText(payload.route, 255) || '/';
      const cleanStack = payload.componentStack ? sanitizeText(payload.componentStack, 2000) : null;
      const cleanReqId = payload.requestId ? sanitizeText(payload.requestId, 64) : null;
      const cleanVersion = payload.appVersion ? sanitizeText(payload.appVersion, 64) : null;

      const fingerprint = crypto
        .createHash('sha256')
        .update(`${cleanRoute}|${cleanMessage}`)
        .digest('hex');

      const existing = await query(
        `SELECT id FROM client_error_logs
         WHERE fingerprint = $1 AND updated_at >= NOW() - INTERVAL '60 seconds'
         ORDER BY updated_at DESC
         LIMIT 1`,
        [fingerprint]
      );

      const errorId = await recordErrorLog({
        errorId: cleanReqId,
        errorName: cleanName,
        errorType: 'frontend',
        severity: 'error',
        message: cleanMessage,
        stackTrace: cleanStack,
        sourcePath: cleanRoute,
        actorRole: optAuth?.role || optAuth?.actorType || 'guest',
        actorId: optAuth?.userId ?? null,
        clientId: optAuth?.clientId ?? null,
        metadata: { appVersion: cleanVersion, deduped: existing.rowCount > 0 },
        forceInTest: true,
      });

      if (existing.rowCount > 0) {
        const up = await query(
          `UPDATE client_error_logs
           SET occurrence_count = occurrence_count + 1, updated_at = NOW()
           WHERE id = $1
           RETURNING id, occurrence_count`,
          [existing.rows[0].id]
        );
        return sendSuccess(res, {
          statusCode: 201,
          message: 'Error report recorded.',
          data: { id: Number(up.rows[0].id), errorId, deduped: true, occurrenceCount: up.rows[0].occurrence_count },
        });
      }

      const ins = await query(
        `INSERT INTO client_error_logs (
           client_id, actor_type, actor_id, name, message, route,
           request_id, component_stack, app_version, fingerprint
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id`,
        [
          optAuth?.clientId ?? null,
          optAuth?.actorType ?? null,
          optAuth?.userId ?? null,
          cleanName,
          cleanMessage,
          cleanRoute,
          cleanReqId,
          cleanStack,
          cleanVersion,
          fingerprint,
        ]
      );

      return sendSuccess(res, {
        statusCode: 201,
        message: 'Error report recorded.',
        data: { id: Number(ins.rows[0].id), errorId, deduped: false },
      });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
