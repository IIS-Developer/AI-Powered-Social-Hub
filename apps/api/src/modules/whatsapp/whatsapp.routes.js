import { Router } from 'express';
import { z } from 'zod';
import { idParamSchema, MODULE_KEYS, PERMISSIONS, USER_ROLES } from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { checkClientLimit } from '../../middlewares/limit.middleware.js';
import { requireModule, requirePermission, requireRole } from '../../middlewares/permission.middleware.js';
import { requireTenant } from '../../middlewares/tenant.middleware.js';
import { listQuerySchema, validate } from '../../middlewares/validate.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { AppError } from '../../utils/appError.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { whatsappProvider } from './whatsappProvider.adapter.js';
import { parseListQuery, buildOrderBy, paginatedData, wantsPagination } from '../../utils/pagination.js';
import { maskPhoneForDisplay, phonesMatch } from '../../utils/phone.js';

const router = Router();

// Super Admin without an explicit client header manages platform-owned connectors (client_id IS NULL).
function resolveWhatsappScope(req, res, next) {
  if (req.auth?.role === 'super_admin') {
    const requested = req.headers?.['x-client-id'] || req.query?.clientId || req.body?.clientId;
    if (!requested) {
      req.tenantId = null;
      req.isPlatformScope = true;
      return next();
    }
  }
  req.isPlatformScope = false;
  return requireTenant(req, res, next);
}

function checkWhatsappLimitIfTenant(req, res, next) {
  if (req.tenantId === null && req.auth?.role === 'super_admin') {
    return next();
  }
  return checkClientLimit('whatsapp_accounts', 1)(req, res, next);
}

const connectSchema = z.object({
  label: z.string().trim().min(2).max(150),
  countryCode: z.string().trim().max(8).optional().or(z.literal('')),
  phoneNumber: z.string().trim().max(30).optional().or(z.literal('')),
  method: z.literal('qr').optional().default('qr'),
  dailyCap: z.number().int().min(1).max(5000).default(250),
  force: z.boolean().optional(),
});

/**
 * @openapi
 * /whatsapp/accounts:
 *   get:
 *     tags: [WhatsApp]
 *     summary: List WhatsApp accounts for the active tenant (encrypted session credentials never exposed)
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: WhatsApp accounts list
 */
const waScopeQuerySchema = z.object({ clientId: z.any().optional() }).passthrough();
const waMessagesQuerySchema = listQuerySchema(['id', 'created_at', 'status', 'sent_at'], 'created_at', {
  clientId: z.any().optional(),
});
const waConnectBodySchema = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  phoneNumber: z.string().max(32).optional(),
  method: z.enum(['qr', 'pairing_code']).optional(),
}).passthrough();
const waConfirmTestBodySchema = z.object({ phoneNumber: z.string().max(32).optional() }).passthrough();
const waReconnectBodySchema = z.object({
  force: z.boolean().optional(),
  phoneNumber: z.string().max(32).optional(),
  clearAuth: z.boolean().optional(),
}).passthrough();
const waAssignUsersBodySchema = z.object({
  userIds: z.array(z.coerce.number().int().positive()).max(500).optional().default([]),
});

router.get(
  '/accounts',
  authenticate,
  resolveWhatsappScope,
  requireModule(MODULE_KEYS.WHATSAPP),
  requirePermission(PERMISSIONS.WHATSAPP_VIEW),
  validate({ query: waScopeQuerySchema }),
  async (req, res, next) => {
    try {
      const isStaff = req.auth?.role === 'client_staff';
      const params = isStaff ? [req.tenantId, req.auth.userId] : [req.tenantId];
      const staffFilter = isStaff
        ? `AND EXISTS (
             SELECT 1 FROM whatsapp_account_users wau
             WHERE wau.client_id = wa.client_id
               AND wau.whatsapp_account_id = wa.id
               AND wau.user_id = $2
           )`
        : '';
      const accRes = await query(
        `SELECT wa.id, wa.client_id, wa.label, wa.phone_number, wa.provider, wa.status, wa.daily_cap,
                CASE WHEN wa.last_activity_at IS NOT NULL AND wa.last_activity_at::date < CURRENT_DATE THEN 0 ELSE wa.messages_sent_today END AS messages_sent_today,
                wa.last_activity_at, wa.is_active, wa.created_at
         FROM whatsapp_accounts wa
         WHERE wa.client_id IS NOT DISTINCT FROM $1 AND wa.is_active = TRUE ${staffFilter}
         ORDER BY wa.id DESC`,
        params
      );
      const enriched = await Promise.all(
        accRes.rows.map(async (row) => {
          const liveStatus = await whatsappProvider.getAccountLiveStatus(row);
          return {
            ...row,
            live_status: liveStatus,
            status: liveStatus === 'active' ? 'connected' : liveStatus,
          };
        })
      );
      return sendSuccess(res, { message: 'WhatsApp accounts retrieved.', data: enriched });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /whatsapp/connect:
 *   post:
 *     tags: [WhatsApp]
 *     summary: Initialize a Baileys WhatsApp connection (QR or Pairing Code)
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Pairing initialized }
 * /whatsapp/{id}/qr:
 *   get:
 *     tags: [WhatsApp]
 *     summary: Get QR code / pairing code and connection status
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: QR or pairing info }
 * /whatsapp/{id}/status:
 *   get:
 *     tags: [WhatsApp]
 *     summary: Get WhatsApp account status and runtime socket state
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Account status }
 * /whatsapp/{id}/disconnect:
 *   post:
 *     tags: [WhatsApp]
 *     summary: Disconnect and clear local Baileys session keys
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Account disconnected }
 * /whatsapp/{id}/reconnect:
 *   post:
 *     tags: [WhatsApp]
 *     summary: Reinitialize Baileys pairing for a WhatsApp account
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Reconnection initialized }
 * /whatsapp/{id}/users:
 *   get:
 *     tags: [WhatsApp]
 *     summary: List staff assigned to a WhatsApp account
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Assigned staff }
 *   put:
 *     tags: [WhatsApp]
 *     summary: Assign staff access to a WhatsApp account
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Assignments updated }
 */
// Staff can only operate QR/reconnect/disconnect on WhatsApp accounts assigned to them.
async function assertStaffAssigned(req, accountId) {
  if (req.auth?.role !== 'client_staff') return;
  const check = await query(
    `SELECT 1 FROM whatsapp_account_users
     WHERE client_id = $1 AND whatsapp_account_id = $2 AND user_id = $3`,
    [req.tenantId, Number(accountId), req.auth.userId]
  );
  if (check.rowCount === 0) {
    throw new AppError('This WhatsApp account is not assigned to you.', {
      statusCode: 403,
      code: 'WHATSAPP_NOT_ASSIGNED',
    });
  }
}

router.post(
  '/connect',
  authenticate,
  resolveWhatsappScope,
  requireModule(MODULE_KEYS.WHATSAPP),
  requirePermission(PERMISSIONS.WHATSAPP_ADD),
  validate({ body: waConnectBodySchema }),
  async (req, res, next) => {
    try {
      const hasOptionalPhone = Boolean(String(req.body?.phoneNumber || '').trim());
      if (!hasOptionalPhone) {
        try {
          await new Promise((resolve, reject) => {
            checkWhatsappLimitIfTenant(req, res, (err) => (err ? reject(err) : resolve()));
          });
        } catch (limitErr) {
          const offlineRes = await query(
            `SELECT id, label FROM whatsapp_accounts
             WHERE client_id IS NOT DISTINCT FROM $1 AND is_active = TRUE AND status <> 'connected'
             LIMIT 1`,
            [req.tenantId]
          ).catch(() => ({ rowCount: 0 }));
          if (offlineRes.rowCount > 0) {
            throw new AppError(
              `${limitErr.message} You have an offline WhatsApp account ("${offlineRes.rows[0].label}") — click Reconnect on it instead of adding a new slot.`,
              { statusCode: limitErr.statusCode || 403, code: limitErr.code || 'LIMIT_EXCEEDED' }
            );
          }
          throw limitErr;
        }
      }

      const payload = connectSchema.parse(req.body);
      const rawDigits = String(payload.phoneNumber || '').replace(/\D/g, '').replace(/^0+/, '');
      const ccDigits = String(payload.countryCode || '').replace(/\D/g, '');
      const fullPhone = rawDigits
        ? (String(payload.phoneNumber || '').trim().startsWith('+') || rawDigits.length > 10 || !ccDigits
            ? rawDigits
            : `${ccDigits}${rawDigits}`)
        : '';

      let relinkTarget = null;
      if (fullPhone) {
        const phoneCandidates = await query(
          `SELECT id, client_id, label, phone_number, provider, status, daily_cap, messages_sent_today, created_at
           FROM whatsapp_accounts
           WHERE client_id IS NOT DISTINCT FROM $1
             AND is_active = TRUE
             AND phone_number IS NOT NULL
           ORDER BY id ASC`,
          [req.tenantId]
        );
        const matched = phoneCandidates.rows.find((row) => phonesMatch(row.phone_number, fullPhone));
        if (matched) {
          const runtime = whatsappProvider.getRuntimeStatus(matched.id);
          if (runtime?.status === 'connected' || matched.status === 'connected') {
            const linkedAs = `${matched.label} (${maskPhoneForDisplay(runtime?.phoneNumber || matched.phone_number)})`;
            throw new AppError(`This number is already connected on ${linkedAs}.`, {
              statusCode: 409,
              code: 'ALREADY_CONNECTED',
              details: [{ accountId: matched.id, phoneNumber: matched.phone_number, label: matched.label }],
            });
          }
          await assertStaffAssigned(req, matched.id);
          const updated = await query(
            `UPDATE whatsapp_accounts
             SET status = 'qr_ready', provider = 'baileys', updated_at = NOW()
             WHERE id = $1
             RETURNING id, client_id, label, phone_number, provider, status, daily_cap, messages_sent_today, created_at`,
            [matched.id]
          );
          relinkTarget = updated.rows[0];
        }
      }

      if (relinkTarget) {
        const pairing = await whatsappProvider.initConnection({
          clientId: req.tenantId,
          accountId: Number(relinkTarget.id),
          label: relinkTarget.label,
          phoneNumber: relinkTarget.phone_number,
          method: payload.method,
          clearAuth: true,
          initiatedByUserId: req.auth.userId,
          initiatedByRole: req.auth.role,
        });
        await recordAuditLog({
          clientId: req.tenantId,
          actorType: req.auth.actorType,
          actorId: req.auth.userId,
          action: 'WHATSAPP_CONNECTION_STARTED',
          entityType: 'whatsapp_account',
          entityId: Number(relinkTarget.id),
          metadata: { label: relinkTarget.label, relinked: true },
          req,
        });
        return sendSuccess(res, {
          statusCode: 200,
          message: 'Re-linking existing offline WhatsApp account.',
          data: { account: relinkTarget, pairing, relinked: true },
        });
      }

      // Enforce workspace WhatsApp quota when creating a new slot (if not already checked above)
      if (hasOptionalPhone) {
        try {
          await new Promise((resolve, reject) => {
            checkWhatsappLimitIfTenant(req, res, (err) => (err ? reject(err) : resolve()));
          });
        } catch (limitErr) {
          const offlineRes = await query(
            `SELECT id, label FROM whatsapp_accounts
             WHERE client_id IS NOT DISTINCT FROM $1 AND is_active = TRUE AND status <> 'connected'
             LIMIT 1`,
            [req.tenantId]
          ).catch(() => ({ rowCount: 0 }));
          if (offlineRes.rowCount > 0) {
            throw new AppError(
              `${limitErr.message} You have an offline WhatsApp account ("${offlineRes.rows[0].label}") — click Reconnect on it instead of adding a new slot.`,
              { statusCode: limitErr.statusCode || 403, code: limitErr.code || 'LIMIT_EXCEEDED' }
            );
          }
          throw limitErr;
        }
      }

      if (!payload.force) {
        const candidatesRes = await query(
          `SELECT id, label, phone_number, status
           FROM whatsapp_accounts
           WHERE client_id IS NOT DISTINCT FROM $1
             AND is_active = TRUE
             AND (
               ($2 <> '' AND phone_number = $2)
               OR LOWER(label) = LOWER($3)
             )`,
          [req.tenantId, fullPhone, payload.label]
        );
        for (const cand of candidatesRes.rows) {
          const runtime = whatsappProvider.getRuntimeStatus(cand.id);
          if (runtime?.status === 'connected') {
            const linkedAs = runtime.phoneNumber || cand.phone_number || cand.label;
            throw new AppError(`This number is already connected as ${linkedAs}.`, {
              statusCode: 409,
              code: 'ALREADY_CONNECTED',
              details: [{ accountId: cand.id, phoneNumber: linkedAs, label: cand.label }],
            });
          }
          if (
            payload.label &&
            String(cand.label || '').trim().toLowerCase() === payload.label.trim().toLowerCase() &&
            (cand.phone_number !== null || fullPhone !== '')
          ) {
            throw new AppError('A WhatsApp account with this name already exists.', {
              statusCode: 409,
              code: 'ALREADY_REGISTERED',
              field: 'label',
            });
          }
        }
      }

      const account = await withTransaction(async (tx) => {
        let targetAcc = null;
        if (!fullPhone) {
          const existingUnlinked = await tx.query(
            `SELECT id, client_id, label, phone_number, provider, status, daily_cap, messages_sent_today, created_at
             FROM whatsapp_accounts
             WHERE client_id IS NOT DISTINCT FROM $1
               AND is_active = TRUE
               AND phone_number IS NULL
               AND last_activity_at IS NULL
               AND LOWER(label) = LOWER($2)
               AND status IN ('qr_ready', 'disconnected')
             ORDER BY id ASC
             LIMIT 1`,
            [req.tenantId, payload.label]
          );
          if (existingUnlinked.rowCount > 0) {
            const reused = await tx.query(
              `UPDATE whatsapp_accounts
               SET status = 'qr_ready', provider = 'baileys', updated_at = NOW()
               WHERE id = $1
               RETURNING id, client_id, label, phone_number, provider, status, daily_cap, messages_sent_today, created_at`,
              [existingUnlinked.rows[0].id]
            );
            targetAcc = reused.rows[0];
          }
        }

        if (!targetAcc) {
          const ins = await tx.query(
            `INSERT INTO whatsapp_accounts (client_id, label, phone_number, provider, status, daily_cap, created_by)
             VALUES ($1, $2, $3, 'baileys', 'qr_ready', $4, $5)
             RETURNING id, client_id, label, phone_number, provider, status, daily_cap, messages_sent_today, created_at`,
            [req.tenantId, payload.label, fullPhone || null, payload.dailyCap, req.auth.userId]
          );
          targetAcc = ins.rows[0];
        }

        if (req.auth?.role === 'client_staff' && req.tenantId) {
          await tx.query(
            `INSERT INTO whatsapp_account_users (client_id, whatsapp_account_id, user_id, assigned_by)
             VALUES ($1, $2, $3, $3)
             ON CONFLICT (client_id, whatsapp_account_id, user_id) DO NOTHING`,
            [req.tenantId, targetAcc.id, req.auth.userId]
          );
        }
        return targetAcc;
      });

      const pairing = await whatsappProvider.initConnection({
        clientId: req.tenantId,
        accountId: Number(account.id),
        label: account.label,
        phoneNumber: account.phone_number,
        method: payload.method,
        clearAuth: true,
        initiatedByUserId: req.auth.userId,
        initiatedByRole: req.auth.role,
      });

      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'WHATSAPP_CONNECTION_STARTED',
        entityType: 'whatsapp_account',
        entityId: Number(account.id),
        metadata: { label: account.label },
        req,
      });

      return sendSuccess(res, {
        statusCode: 201,
        message: 'WhatsApp pairing initialized.',
        data: { account, pairing },
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  '/:id/qr-stream',
  authenticate,
  resolveWhatsappScope,
  requireModule(MODULE_KEYS.WHATSAPP),
  requirePermission(PERMISSIONS.WHATSAPP_VIEW),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const accId = Number(req.params.id);
      const tempOutcome = await whatsappProvider.getTempOutcome(accId);
      if (tempOutcome) {
        return sendSuccess(res, {
          message: 'QR / pairing outcome retrieved.',
          data: tempOutcome,
        });
      }
      await assertStaffAssigned(req, accId);
      const accRes = await query(
        `SELECT id, client_id, label, phone_number, status
         FROM whatsapp_accounts
         WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2`,
        [accId, req.tenantId]
      );
      if (accRes.rowCount === 0) {
        throw new AppError('WhatsApp account not found.', { statusCode: 404, code: 'WHATSAPP_NOT_FOUND' });
      }
      const acc = accRes.rows[0];

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      let closed = false;
      req.on('close', () => {
        closed = true;
      });

      const currentRt = whatsappProvider.getRuntimeStatus(accId);
      if (!currentRt || (currentRt.status !== 'qr_ready' && currentRt.status !== 'connecting' && currentRt.status !== 'connected')) {
        if (acc.status !== 'connected') {
          void whatsappProvider
            .initConnection({
              clientId: req.tenantId,
              accountId: accId,
              label: acc.label || `Account ${accId}`,
              phoneNumber: acc.phone_number,
              method: 'qr',
              clearAuth: false,
            })
            .catch(() => {});
        }
      }

      let lastFingerprint = '';
      let pingTick = 0;
      const pushSnapshot = async () => {
        if (closed) return true;
        const rt = whatsappProvider.getRuntimeStatus(accId);
        let payload = rt;
        if (!payload && (acc.status === 'connected' || acc.status === 'qr_expired')) {
          payload = { accountId: accId, status: acc.status, phoneNumber: acc.phone_number || null };
        } else if (!payload && pingTick % 4 === 0) {
          const fresh = await query(
            `SELECT status, phone_number FROM whatsapp_accounts WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2`,
            [accId, req.tenantId]
          ).catch(() => ({ rows: [] }));
          const freshRow = fresh.rows[0];
          if (freshRow && (freshRow.status === 'connected' || freshRow.status === 'qr_expired')) {
            payload = { accountId: accId, status: freshRow.status, phoneNumber: freshRow.phone_number || null };
          }
        }
        if (payload) {
          const fp = `${payload.status}|${payload.qrDataUrl || ''}|${payload.phoneNumber || ''}|${payload.lastError || ''}`;
          if (fp !== lastFingerprint) {
            lastFingerprint = fp;
            res.write(`data: ${JSON.stringify(payload)}\n\n`);
          }
          if (payload.status === 'connected' || payload.status === 'qr_expired') {
            return true;
          }
        }
        pingTick += 1;
        if (pingTick % 30 === 0) {
          res.write(': keepalive\n\n');
        }
        return false;
      };

      const doneNow = await pushSnapshot();
      if (doneNow || closed) {
        res.end();
        return;
      }

      const maxMs = 240_000;
      const startedAt = Date.now();
      const timer = setInterval(async () => {
        if (closed || Date.now() - startedAt > maxMs) {
          clearInterval(timer);
          if (!closed) res.end();
          return;
        }
        const done = await pushSnapshot().catch(() => false);
        if (done) {
          clearInterval(timer);
          if (!closed) res.end();
        }
      }, 450);
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/:id/qr',
  authenticate,
  resolveWhatsappScope,
  requireModule(MODULE_KEYS.WHATSAPP),
  requirePermission(PERMISSIONS.WHATSAPP_VIEW),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const accId = Number(req.params.id);
      const tempOutcome = await whatsappProvider.getTempOutcome(accId);
      if (tempOutcome) {
        return sendSuccess(res, {
          message: 'QR / pairing outcome retrieved.',
          data: tempOutcome,
        });
      }
      await assertStaffAssigned(req, accId);
      const sessRes = await query(
        `SELECT ws.session_state, wa.status, wa.label, wa.phone_number
         FROM whatsapp_sessions ws
         JOIN whatsapp_accounts wa ON wa.id = ws.whatsapp_account_id
         WHERE ws.whatsapp_account_id = $1 AND ws.client_id IS NOT DISTINCT FROM $2`,
        [accId, req.tenantId]
      );
      const runtime = whatsappProvider.getRuntimeStatus(accId);
      if (sessRes.rowCount === 0 && !runtime) {
        throw new AppError('WhatsApp session not found.', { statusCode: 404, code: 'WHATSAPP_NOT_FOUND' });
      }
      const dbRow = sessRes.rows[0] || {};
      const state = dbRow.session_state || {};
      return sendSuccess(res, {
        message: 'QR / pairing info retrieved.',
        data: {
          accountId: accId,
          label: dbRow.label || state.label,
          status: runtime?.status || dbRow.status,
          method: runtime?.method || state.method || 'qr',
          pairingCode: runtime?.pairingCode ?? state?.pairingCode ?? null,
          qrPayload: runtime?.qrPayload ?? state?.qrPayload ?? null,
          qrDataUrl: runtime?.qrDataUrl ?? state?.qrDataUrl ?? null,
          phoneNumber: runtime?.phoneNumber || dbRow.phone_number || null,
          pushName: runtime?.pushName || state?.pushName || null,
          lastError: runtime?.lastError || null,
        },
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  '/:id/status',
  authenticate,
  resolveWhatsappScope,
  requireModule(MODULE_KEYS.WHATSAPP),
  requirePermission(PERMISSIONS.WHATSAPP_VIEW),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const accId = Number(req.params.id);
      const tempOutcome = await whatsappProvider.getTempOutcome(accId);
      if (tempOutcome) {
        return sendSuccess(res, {
          message: 'QR / pairing outcome retrieved.',
          data: tempOutcome,
        });
      }
      await assertStaffAssigned(req, accId);
      const accRes = await query(
        `SELECT id, label, phone_number, status, daily_cap, messages_sent_today, last_activity_at
         FROM whatsapp_accounts WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2 AND is_active = TRUE`,
        [accId, req.tenantId]
      );
      if (accRes.rowCount === 0) {
        throw new AppError('WhatsApp account not found.', { statusCode: 404, code: 'WHATSAPP_NOT_FOUND' });
      }
      const runtime = whatsappProvider.getRuntimeStatus(accId);
      return sendSuccess(res, {
        message: 'WhatsApp status.',
        data: { ...accRes.rows[0], runtime },
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/:id/confirm-test',
  authenticate,
  resolveWhatsappScope,
  requireModule(MODULE_KEYS.WHATSAPP),
  requirePermission(PERMISSIONS.WHATSAPP_EDIT),
  validate({ params: idParamSchema, body: waConfirmTestBodySchema }),
  async (req, res, next) => {
    try {
      if (process.env.NODE_ENV === 'production') {
        throw new AppError('Test WhatsApp adapter is disabled in production.', {
          statusCode: 403,
          code: 'TEST_MODE_DISABLED',
        });
      }
      const accId = Number(req.params.id);
      const exists = await query(
        `SELECT id FROM whatsapp_accounts WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2 AND is_active = TRUE`,
        [accId, req.tenantId]
      );
      if (exists.rowCount === 0) {
        throw new AppError('WhatsApp account not found.', { statusCode: 404, code: 'WHATSAPP_NOT_FOUND' });
      }
      const result = await whatsappProvider.confirmConnected({
        clientId: req.tenantId,
        accountId: accId,
        phoneNumber: req.body?.phoneNumber || '9000000099',
      });
      return sendSuccess(res, { message: 'Test WhatsApp account marked connected.', data: result });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/:id/disconnect',
  authenticate,
  resolveWhatsappScope,
  requireModule(MODULE_KEYS.WHATSAPP),
  requirePermission(PERMISSIONS.WHATSAPP_EDIT),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const accId = Number(req.params.id);
      const tempOutcome = await whatsappProvider.getTempOutcome(accId);
      if (tempOutcome) {
        return sendSuccess(res, {
          message: 'QR / pairing outcome retrieved.',
          data: tempOutcome,
        });
      }
      await assertStaffAssigned(req, accId);
      const exists = await query(
        `SELECT id FROM whatsapp_accounts WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2 AND is_active = TRUE`,
        [accId, req.tenantId]
      );
      if (exists.rowCount === 0) {
        throw new AppError('WhatsApp account not found.', { statusCode: 404, code: 'WHATSAPP_NOT_FOUND' });
      }
      const result = await whatsappProvider.disconnect({ clientId: req.tenantId, accountId: accId });
      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'WHATSAPP_DISCONNECTED',
        entityType: 'whatsapp_account',
        entityId: accId,
        req,
      });
      return sendSuccess(res, { message: 'WhatsApp account disconnected.', data: result });
    } catch (err) {
      return next(err);
    }
  }
);

router.delete(
  '/:id',
  authenticate,
  resolveWhatsappScope,
  requireModule(MODULE_KEYS.WHATSAPP),
  requirePermission(PERMISSIONS.WHATSAPP_EDIT),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const accId = Number(req.params.id);
      const tempOutcome = await whatsappProvider.getTempOutcome(accId);
      if (tempOutcome) {
        return sendSuccess(res, {
          message: 'QR / pairing outcome retrieved.',
          data: tempOutcome,
        });
      }
      await assertStaffAssigned(req, accId);
      const exists = await query(
        `SELECT id, label, is_active FROM whatsapp_accounts WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2`,
        [accId, req.tenantId]
      );
      if (exists.rowCount === 0) {
        throw new AppError('WhatsApp account not found.', { statusCode: 404, code: 'WHATSAPP_NOT_FOUND' });
      }
      if (!exists.rows[0].is_active) {
        return sendSuccess(res, { message: 'WhatsApp account removed.' });
      }
      await whatsappProvider.disconnect({ clientId: req.tenantId, accountId: accId }).catch(() => {});
      await query(
        `UPDATE whatsapp_accounts SET is_active = FALSE, status = 'disconnected', updated_at = NOW() WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2`,
        [accId, req.tenantId]
      );
      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'WHATSAPP_ACCOUNT_REMOVED',
        entityType: 'whatsapp_account',
        entityId: accId,
        metadata: { label: exists.rows[0].label },
        req,
      });
      return sendSuccess(res, { message: 'WhatsApp account removed.' });
    } catch (err) {
      return next(err);
    }
  }
);

const updateAccountSchema = z.object({
  label: z.string().trim().min(2).max(150).optional(),
  dailyCap: z.number().int().min(1).max(5000).optional(),
});

router.patch(
  '/:id',
  authenticate,
  resolveWhatsappScope,
  requireModule(MODULE_KEYS.WHATSAPP),
  requirePermission(PERMISSIONS.WHATSAPP_EDIT),
  validate({ params: idParamSchema, body: updateAccountSchema }),
  async (req, res, next) => {
    try {
      const accId = Number(req.params.id);
      const tempOutcome = await whatsappProvider.getTempOutcome(accId);
      if (tempOutcome) {
        return sendSuccess(res, {
          message: 'QR / pairing outcome retrieved.',
          data: tempOutcome,
        });
      }
      await assertStaffAssigned(req, accId);
      const body = updateAccountSchema.parse(req.body || {});
      if (body.label !== undefined) {
        const dupAcc = await query(
          `SELECT id FROM whatsapp_accounts
           WHERE client_id IS NOT DISTINCT FROM $1 AND is_active = TRUE AND LOWER(label) = LOWER($2) AND id <> $3
           LIMIT 1`,
          [req.tenantId, body.label.trim(), accId]
        );
        if (dupAcc.rowCount > 0) {
          throw new AppError('A WhatsApp account with this name already exists.', {
            statusCode: 409,
            code: 'ALREADY_REGISTERED',
            field: 'label',
          });
        }
      }
      const sets = [];
      const params = [accId, req.tenantId];
      if (body.label !== undefined) {
        params.push(body.label);
        sets.push(`label = $${params.length}`);
      }
      if (body.dailyCap !== undefined) {
        params.push(body.dailyCap);
        sets.push(`daily_cap = $${params.length}`);
      }
      if (sets.length === 0) {
        throw new AppError('Nothing to update.', { statusCode: 400, code: 'NOTHING_TO_UPDATE' });
      }
      sets.push('updated_at = NOW()');
      const updated = await query(
        `UPDATE whatsapp_accounts SET ${sets.join(', ')}
         WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2 AND is_active = TRUE
         RETURNING id, label, daily_cap`,
        params
      );
      if (updated.rowCount === 0) {
        throw new AppError('WhatsApp account not found.', { statusCode: 404, code: 'WHATSAPP_NOT_FOUND' });
      }
      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'WHATSAPP_ACCOUNT_UPDATED',
        entityType: 'whatsapp_account',
        entityId: accId,
        metadata: body,
        req,
      });
      return sendSuccess(res, { message: 'WhatsApp account updated.', data: updated.rows[0] });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/:id/reconnect',
  authenticate,
  resolveWhatsappScope,
  requireModule(MODULE_KEYS.WHATSAPP),
  requirePermission(PERMISSIONS.WHATSAPP_EDIT),
  validate({ params: idParamSchema, body: waReconnectBodySchema }),
  async (req, res, next) => {
    try {
      const accId = Number(req.params.id);
      const tempOutcome = await whatsappProvider.getTempOutcome(accId);
      if (tempOutcome) {
        return sendSuccess(res, {
          message: 'QR / pairing outcome retrieved.',
          data: tempOutcome,
        });
      }
      await assertStaffAssigned(req, accId);
      const accRes = await query(
        `SELECT id, label, phone_number FROM whatsapp_accounts WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2 AND is_active = TRUE`,
        [accId, req.tenantId]
      );
      if (accRes.rowCount === 0) {
        throw new AppError('WhatsApp account not found.', { statusCode: 404, code: 'WHATSAPP_NOT_FOUND' });
      }
      const acc = accRes.rows[0];
      if (!req.body?.force) {
        const runtime = whatsappProvider.getRuntimeStatus(accId);
        if (runtime?.status === 'connected') {
          const linkedAs = runtime.phoneNumber || acc.phone_number || acc.label;
          throw new AppError(`This number is already connected as ${linkedAs}.`, {
            statusCode: 409,
            code: 'ALREADY_CONNECTED',
            details: [{ accountId: accId, phoneNumber: linkedAs, label: acc.label }],
          });
        }
      }
      const method = 'qr';
      const phone = req.body?.phoneNumber || acc.phone_number;
      await query(`UPDATE whatsapp_accounts SET status = 'qr_ready', provider = 'baileys', updated_at = NOW() WHERE id = $1`, [accId]);
      const pairing = await whatsappProvider.initConnection({
        clientId: req.tenantId,
        accountId: accId,
        label: acc.label,
        phoneNumber: phone,
        method,
        clearAuth: req.body?.clearAuth !== false,
      });
      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'WHATSAPP_RECONNECT_STARTED',
        entityType: 'whatsapp_account',
        entityId: accId,
        metadata: { method },
        req,
      });
      return sendSuccess(res, { message: 'Reconnection initialized.', data: pairing });
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  '/:id/users',
  authenticate,
  requireRole(USER_ROLES.CLIENT_ADMIN),
  requireTenant,
  requireModule(MODULE_KEYS.WHATSAPP),
  requirePermission(PERMISSIONS.WHATSAPP_VIEW),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const accId = Number(req.params.id);
      const accCheck = await query(
        `SELECT id FROM whatsapp_accounts WHERE id = $1 AND client_id = $2 AND is_active = TRUE`,
        [accId, req.tenantId]
      );
      if (accCheck.rowCount === 0) {
        throw new AppError('WhatsApp account not found.', { statusCode: 404, code: 'WHATSAPP_NOT_FOUND' });
      }
      const rows = await query(
        `SELECT wau.user_id, cu.full_name, cu.email
         FROM whatsapp_account_users wau
         JOIN client_users cu ON cu.id = wau.user_id
         WHERE wau.client_id = $1 AND wau.whatsapp_account_id = $2`,
        [req.tenantId, accId]
      );
      return sendSuccess(res, { message: 'Assigned staff retrieved.', data: rows.rows });
    } catch (err) {
      return next(err);
    }
  }
);

router.put(
  '/:id/users',
  authenticate,
  requireRole(USER_ROLES.CLIENT_ADMIN),
  requireTenant,
  requireModule(MODULE_KEYS.WHATSAPP),
  requirePermission(PERMISSIONS.WHATSAPP_EDIT),
  validate({ params: idParamSchema, body: waAssignUsersBodySchema }),
  async (req, res, next) => {
    try {
      const accId = Number(req.params.id);
      const userIds = Array.from(new Set(z.array(z.number().int().positive()).parse(req.body?.userIds || [])));
      await withTransaction(async (tx) => {
        const accCheck = await tx.query(
          `SELECT id FROM whatsapp_accounts WHERE id = $1 AND client_id = $2 AND is_active = TRUE`,
          [accId, req.tenantId]
        );
        if (accCheck.rowCount === 0) {
          throw new AppError('WhatsApp account not found.', { statusCode: 404, code: 'WHATSAPP_NOT_FOUND' });
        }

        if (userIds.length > 0) {
          const validUsers = await tx.query(
            `SELECT id FROM client_users
             WHERE client_id = $1 AND id = ANY($2::bigint[]) AND deleted_at IS NULL`,
            [req.tenantId, userIds]
          );
          if (validUsers.rowCount !== userIds.length) {
            throw new AppError('One or more selected users do not belong to your organization.', {
              statusCode: 403,
              code: 'CROSS_TENANT_USER_FORBIDDEN',
            });
          }
        }

        await tx.query(
          `DELETE FROM whatsapp_account_users WHERE client_id = $1 AND whatsapp_account_id = $2`,
          [req.tenantId, accId]
        );
        if (userIds.length > 0) {
          await tx.query(
            `INSERT INTO whatsapp_account_users (client_id, whatsapp_account_id, user_id, assigned_by)
             SELECT $1, $2, cu.id, $3 FROM client_users cu
             WHERE cu.client_id = $1 AND cu.id = ANY($4::bigint[]) AND cu.deleted_at IS NULL`,
            [req.tenantId, accId, req.auth.userId, userIds]
          );
        }
      });
      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'WHATSAPP_STAFF_ASSIGNED',
        entityType: 'whatsapp_account',
        entityId: accId,
        metadata: { userIds },
        req,
      });
      return sendSuccess(res, { message: 'Staff assignments updated.', data: { accountId: accId, userIds } });
    } catch (err) {
      return next(err);
    }
  }
);

// Sent-message history viewer: recent outbound messages joined with recipient
// contact info and sender account label. Powers the two-pane viewer on /whatsapp.
router.get(
  '/messages',
  authenticate,
  resolveWhatsappScope,
  requireModule(MODULE_KEYS.WHATSAPP),
  requirePermission(PERMISSIONS.WHATSAPP_VIEW),
  validate({ query: waMessagesQuerySchema }),
  async (req, res, next) => {
    try {
      const lp = parseListQuery(req, {
        sortMap: { id: 'm.id', created_at: 'm.created_at', status: 'm.status', sent_at: 'm.sent_at' },
        defaultSort: 'created_at',
        defaultLimit: 50,
      });
      const limit = lp.limit;
      const isPlatform = Boolean(req.isPlatformScope);
      const isStaff = req.auth?.role === 'client_staff';
      const baseParams = isPlatform ? [] : isStaff ? [req.tenantId, req.auth.userId] : [req.tenantId];
      const staffFilter = isStaff
        ? `AND EXISTS (
             SELECT 1 FROM whatsapp_account_users wau
             WHERE wau.client_id = m.client_id
               AND wau.whatsapp_account_id = m.whatsapp_account_id
               AND wau.user_id = $2
           )`
        : '';
      const where = isPlatform
        ? `wa.client_id IS NULL AND m.direction = 'outbound'`
        : `m.client_id = $1 AND m.direction = 'outbound' ${staffFilter}`;
      const orderBy = buildOrderBy(lp.sortExpr, lp.sortOrder, 'm.created_at DESC');

      const paginated = wantsPagination(req) || !!lp.q;
      const selectCols = `m.id, m.content, m.status, m.error_message, m.sent_at, m.delivered_at, m.read_at, m.created_at,
                c.id AS contact_id, c.full_name AS contact_name, c.mobile_number AS contact_mobile,
                wa.id AS account_id, wa.label AS account_label,
                camp.name AS campaign_name`;
      const fromJoin = `FROM messages m
         LEFT JOIN contacts c ON c.id = m.contact_id
         JOIN whatsapp_accounts wa ON wa.id = m.whatsapp_account_id
         LEFT JOIN campaigns camp ON camp.id = m.campaign_id`;

      if (paginated) {
        const searchClause = lp.q
          ? ` AND (c.full_name ILIKE $${baseParams.length + 1} OR c.mobile_number ILIKE $${baseParams.length + 1} OR m.content ILIKE $${baseParams.length + 1} OR wa.label ILIKE $${baseParams.length + 1})`
          : '';
        const countParams = lp.q ? [...baseParams, `%${lp.q}%`] : [...baseParams];
        const countRes = await query(
          `SELECT COUNT(*)::int AS total ${fromJoin} WHERE ${where}${searchClause}`,
          countParams
        );
        const rowParams = [...countParams, limit, lp.offset];
        const rows = await query(
          `SELECT ${selectCols} ${fromJoin} WHERE ${where}${searchClause}${orderBy} LIMIT $${rowParams.length - 1} OFFSET $${rowParams.length}`,
          rowParams
        );
        return sendSuccess(res, {
          message: 'Sent messages retrieved.',
          data: paginatedData(rows.rows, countRes.rows[0]?.total, lp),
        });
      }

      const rowParams = [...baseParams, limit];
      const rows = await query(
        `SELECT ${selectCols} ${fromJoin} WHERE ${where}${orderBy} LIMIT $${rowParams.length}`,
        rowParams
      );
      return sendSuccess(res, { message: 'Sent messages retrieved.', data: rows.rows });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
