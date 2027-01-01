import { Router } from 'express';
import { z } from 'zod';
import { ACTOR_TYPES, MODULE_KEYS, PERMISSIONS } from '@social-hub/shared';
import { query } from '../../config/db.js';
import { env } from '../../config/env.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { requireModule, requirePermission } from '../../middlewares/permission.middleware.js';
import { requireTenant } from '../../middlewares/tenant.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { AppError } from '../../utils/appError.js';
import { verifyPassword } from '../../utils/password.js';
import {
  WHATSAPP_SENDER_SCOPE_SQL,
  assertStaffWhatsappAccountAccess,
  canUsePlatformWhatsapp,
} from '../whatsapp/senderScope.js';
import { whatsappProvider } from '../whatsapp/whatsappProvider.adapter.js';
import {
  CAMPAIGN_SEND_PURPOSES,
  PDF_SEND_PURPOSES,
  SEND_VERIFY_PURPOSES,
  SEND_VERIFY_TTL_SECONDS,
  signSendVerifyToken,
} from './sendVerifyToken.service.js';

const router = Router();

const MAX_FAILED_ATTEMPTS = 5;
const WINDOW_MINUTES = 15;

const verifySendSchema = z
  .object({
    email: z.string().trim().email('Please enter a valid email address.').max(255),
    password: z.string().min(1, 'Password is required.').max(128),
    whatsappAccountId: z.coerce.number().int().positive(),
    purpose: z.enum(SEND_VERIFY_PURPOSES),
    targetId: z.coerce.number().int().positive().nullable().optional(),
    targetScope: z.string().trim().max(64).nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.purpose !== 'campaign_from_excel' && !val.targetId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetId'],
        message: 'targetId is required for this send purpose.',
      });
    }
  });

const checkCampaignModule = requireModule(MODULE_KEYS.CAMPAIGNS);
const checkCampaignPerm = requirePermission(PERMISSIONS.CAMPAIGNS_SEND);
const checkPdfModule = requireModule(MODULE_KEYS.PDF_DELIVERY);
const checkPdfPerm = requirePermission(PERMISSIONS.PDF_DELIVERY_SEND);

function requireSendPermissionForPurpose(req, res, next) {
  const purpose = String(req.body?.purpose || '');
  if (CAMPAIGN_SEND_PURPOSES.includes(purpose)) {
    return checkCampaignModule(req, res, (err) => (err ? next(err) : checkCampaignPerm(req, res, next)));
  }
  if (PDF_SEND_PURPOSES.includes(purpose)) {
    return checkPdfModule(req, res, (err) => (err ? next(err) : checkPdfPerm(req, res, next)));
  }
  return next();
}

function isWorkerSocketRpcMode() {
  return (
    env.nodeEnv !== 'test' &&
    (process.env.WHATSAPP_SOCKET_OWNER === 'worker' || process.env.VERCEL === '1')
  );
}

/**
 * @openapi
 * /auth/verify-send-credentials:
 *   post:
 *     tags: [Auth]
 *     summary: Re-authenticate logged-in user and mint a single-use send verification token
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password, whatsappAccountId, purpose]
 *             properties:
 *               email: { type: string, format: email }
 *               password: { type: string, format: password }
 *               whatsappAccountId: { type: integer }
 *               purpose:
 *                 type: string
 *                 enum: [campaign_send, campaign_from_excel, campaign_retry, campaign_resume, campaign_schedule, campaign_reschedule, pdf_delivery_send, pdf_delivery_retry, pdf_delivery_reschedule]
 *               targetId: { type: integer, nullable: true }
 *               targetScope: { type: string, nullable: true }
 *     responses:
 *       200:
 *         description: Single-use send verification token minted (expires in 120s)
 *       400:
 *         description: Validation error
 *       403:
 *         description: Invalid credentials or missing send permission
 *       404:
 *         description: Target campaign, delivery job, or WhatsApp account not found
 *       409:
 *         description: WhatsApp account not connected (WHATSAPP_NOT_CONNECTED) or account mismatch
 *       429:
 *         description: Too many failed attempts (includes Retry-After header)
 */
router.post(
  '/verify-send-credentials',
  authenticate,
  requireTenant,
  validate({ body: verifySendSchema }),
  requireSendPermissionForPurpose,
  async (req, res, next) => {
    try {
      const payload = verifySendSchema.parse(req.body || {});
      const { actorType, userId, sessionId } = req.auth;

      // a) Rate limit first: 5+ failed credential attempts in 15 min -> 429
      const failRes = await query(
        `SELECT COUNT(*)::int AS cnt, MIN(created_at) AS oldest_at
         FROM audit_logs
         WHERE actor_type = $1
           AND actor_id = $2
           AND action = 'SEND_VERIFY_FAILED'
           AND created_at >= NOW() - INTERVAL '${WINDOW_MINUTES} minutes'`,
        [actorType, userId]
      );
      const failCount = Number(failRes.rows[0]?.cnt || 0);
      if (failCount >= MAX_FAILED_ATTEMPTS) {
        const oldestMs = failRes.rows[0]?.oldest_at ? new Date(failRes.rows[0].oldest_at).getTime() : Date.now();
        const remainingSec = Math.max(1, Math.min(WINDOW_MINUTES * 60, Math.ceil((oldestMs + WINDOW_MINUTES * 60_000 - Date.now()) / 1000)));
        res.setHeader('Retry-After', String(remainingSec));
        throw new AppError('Too many failed verification attempts. Please try again later.', {
          statusCode: 429,
          code: 'TOO_MANY_ATTEMPTS',
          details: { retryAfterSeconds: remainingSec },
        });
      }

      // b) Verify logged-in user's email & password
      const userRes =
        actorType === ACTOR_TYPES.SUPER_ADMIN
          ? await query(
              `SELECT id, email, password_hash FROM system_admins WHERE id = $1 AND is_active = TRUE`,
              [userId]
            )
          : await query(
              `SELECT id, email, password_hash FROM client_users WHERE id = $1 AND client_id = $2 AND is_active = TRUE AND deleted_at IS NULL`,
              [userId, req.auth.clientId]
            );
      const userRow = userRes.rows[0];
      const emailOk = Boolean(
        userRow &&
          String(userRow.email || '').trim().toLowerCase() === payload.email.trim().toLowerCase()
      );
      const passwordOk = emailOk ? await verifyPassword(payload.password, userRow.password_hash) : false;

      if (!userRow || !emailOk || !passwordOk) {
        await recordAuditLog({
          clientId: req.tenantId ?? req.auth.clientId ?? null,
          actorType,
          actorId: userId,
          action: 'SEND_VERIFY_FAILED',
          entityType: 'send_verification',
          entityId: payload.targetId || null,
          metadata: { purpose: payload.purpose, reason: 'invalid_credentials' },
          req,
        });
        throw new AppError('Invalid email or password.', {
          statusCode: 403,
          code: 'INVALID_CREDENTIALS',
        });
      }

      // c) Server-side authorization of target + WhatsApp account scope
      if (CAMPAIGN_SEND_PURPOSES.includes(payload.purpose) && payload.purpose !== 'campaign_from_excel') {
        const campRes = await query(
          `SELECT id, whatsapp_account_id FROM campaigns WHERE id = $1 AND client_id = $2`,
          [payload.targetId, req.tenantId]
        );
        if (campRes.rowCount === 0) {
          throw new AppError('Campaign not found.', { statusCode: 404, code: 'CAMPAIGN_NOT_FOUND' });
        }
        if (Number(campRes.rows[0].whatsapp_account_id) !== Number(payload.whatsappAccountId)) {
          throw new AppError('Selected WhatsApp account does not match this campaign.', {
            statusCode: 403,
            code: 'WHATSAPP_ACCOUNT_MISMATCH',
          });
        }
      } else if (PDF_SEND_PURPOSES.includes(payload.purpose)) {
        const jobRes = await query(
          `SELECT id FROM pdf_generation_jobs WHERE id = $1 AND client_id = $2`,
          [payload.targetId, req.tenantId]
        );
        if (jobRes.rowCount === 0) {
          throw new AppError('PDF generation job not found.', { statusCode: 404, code: 'JOB_NOT_FOUND' });
        }
      }

      const accRes = await query(
        `SELECT id, client_id, status FROM whatsapp_accounts WHERE ${WHATSAPP_SENDER_SCOPE_SQL}`,
        [payload.whatsappAccountId, req.tenantId, canUsePlatformWhatsapp(req.auth?.role)]
      );
      if (accRes.rowCount === 0) {
        throw new AppError('WhatsApp account not found.', { statusCode: 404, code: 'WHATSAPP_NOT_FOUND' });
      }
      await assertStaffWhatsappAccountAccess({
        tenantId: req.tenantId,
        userId,
        role: req.auth?.role,
        whatsappAccountId: payload.whatsappAccountId,
      });

      // d) Require account connected (embedded live check vs worker-RPC stored status only)
      const acc = accRes.rows[0];
      const storedConnected = ['connected', 'active'].includes(String(acc.status || '').toLowerCase());
      if (isWorkerSocketRpcMode()) {
        if (!storedConnected) {
          throw new AppError(
            'Your WhatsApp number is not linked yet. Connect it on the WhatsApp page before sending.',
            { statusCode: 409, code: 'WHATSAPP_NOT_CONNECTED' }
          );
        }
      } else {
        const liveStatus = await whatsappProvider.getAccountLiveStatus(acc);
        if (!storedConnected || liveStatus !== 'active') {
          throw new AppError(
            'Your WhatsApp sender is currently offline. Reconnect it on the WhatsApp page before sending.',
            { statusCode: 409, code: 'WHATSAPP_NOT_CONNECTED' }
          );
        }
      }

      // e) Prune expired (>24h), mint token, persist row, audit success
      await query(`DELETE FROM send_verification_tokens WHERE expires_at < NOW() - INTERVAL '24 hours'`).catch(() => {});

      const { token, jti } = signSendVerifyToken({
        sub: userId,
        actorType,
        clientId: req.tenantId,
        sessionId,
        whatsappAccountId: payload.whatsappAccountId,
        purpose: payload.purpose,
        targetId: payload.targetId ?? null,
        targetScope: payload.targetScope ?? null,
      });

      await query(
        `INSERT INTO send_verification_tokens (
           jti, actor_type, user_id, client_id, session_id,
           whatsapp_account_id, purpose, target_id, target_scope, expires_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW() + INTERVAL '${SEND_VERIFY_TTL_SECONDS} seconds')`,
        [
          jti,
          actorType,
          userId,
          req.tenantId ?? null,
          sessionId,
          payload.whatsappAccountId,
          payload.purpose,
          payload.targetId ?? null,
          payload.targetScope ?? null,
        ]
      );

      await recordAuditLog({
        clientId: req.tenantId ?? req.auth.clientId ?? null,
        actorType,
        actorId: userId,
        action: 'SEND_VERIFY_SUCCESS',
        entityType: 'send_verification',
        entityId: payload.targetId ?? null,
        metadata: {
          purpose: payload.purpose,
          whatsappAccountId: payload.whatsappAccountId,
        },
        req,
      });

      return sendSuccess(res, {
        message: 'Send verification successful.',
        data: {
          verificationToken: token,
          expiresInSeconds: SEND_VERIFY_TTL_SECONDS,
        },
      });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
