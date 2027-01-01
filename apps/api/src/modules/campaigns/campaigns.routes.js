import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { idParamSchema, MODULE_KEYS, PERMISSIONS } from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { assertClientLimit } from '../../middlewares/limit.middleware.js';
import { requireModule, requirePermission } from '../../middlewares/permission.middleware.js';
import { requireTenant } from '../../middlewares/tenant.middleware.js';
import { listQuerySchema, validate } from '../../middlewares/validate.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { AppError } from '../../utils/appError.js';
import { parseFutureScheduledAt as parseScheduledAt } from '../../utils/schedule.js';
import { digitsOnly, phoneLookupKeys } from '../../utils/phone.js';
import {
  WHATSAPP_SENDER_SCOPE_SQL,
  canUsePlatformWhatsapp,
  assertStaffWhatsappAccountAccess as assertStaffWhatsappAccess,
} from '../whatsapp/senderScope.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { parseListQuery, buildOrderBy, paginatedData, wantsPagination } from '../../utils/pagination.js';
import { enqueueJob, QUEUE_NAMES, removeDelayedJob } from '../../queues/queueFactory.js';
import { deleteMediaAsset, getMediaUploadSignature, isCloudinaryEnabled, isTrustedCloudinaryUrl, uploadMediaBuffer } from '../../config/cloudinary.js';
import { idempotency } from '../../middlewares/idempotency.middleware.js';
import { assertSendVerified } from '../../middlewares/sendVerify.middleware.js';
import { runDueScheduledCatchup } from '../../services/scheduledCatchup.service.js';
import { processCampaignSend, validateCampaignBeforeEnqueue } from './campaignSend.processor.js';

const router = Router();
const uploadMedia = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 16 * 1024 * 1024 },
});

const MEDIA_MIMES = {
  image: { mimes: new Set(['image/jpeg', 'image/png', 'image/webp']), maxBytes: 5 * 1024 * 1024, resourceType: 'image' },
  video: { mimes: new Set(['video/mp4', 'video/webm', 'video/quicktime']), maxBytes: 16 * 1024 * 1024, resourceType: 'video' },
  audio: { mimes: new Set(['audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/x-m4a']), maxBytes: 16 * 1024 * 1024, resourceType: 'video' },
};

function validateMediaFields(payload) {
  const mediaType = payload.mediaType || 'none';
  if (mediaType === 'none') {
    return { mediaType: 'none', mediaUrl: null, mediaMime: null, mediaFilename: null, mediaDurationSec: null };
  }
  if (!payload.mediaUrl || !isTrustedCloudinaryUrl(payload.mediaUrl)) {
    throw new AppError('Media URL must be a trusted Cloudinary HTTPS URL.', {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      field: 'mediaUrl',
    });
  }
  if ((mediaType === 'video' || mediaType === 'audio') && Number(payload.mediaDurationSec || 0) > 30.5) {
    throw new AppError('Audio and video must be 30 seconds or shorter.', {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      field: 'media',
    });
  }
  return {
    mediaType,
    mediaUrl: payload.mediaUrl,
    mediaMime: payload.mediaMime || null,
    mediaFilename: payload.mediaFilename || null,
    mediaDurationSec: payload.mediaDurationSec ?? null,
  };
}

// Super Admin may send via platform-owned connectors (client_id IS NULL)
// in addition to the active tenant's own accounts — see senderScope.js.
// Client staff may only send via WhatsApp accounts explicitly assigned to them.
async function assertStaffWhatsappAccountAccess(req, whatsappAccountId, db = null) {
  return assertStaffWhatsappAccess({
    tenantId: req.tenantId,
    userId: req.auth?.userId,
    role: req.auth?.role,
    whatsappAccountId,
    db,
  });
}

const createCampaignSchema = z.object({
  name: z.string().trim().min(2).max(200),
  whatsappAccountId: z.number().int().positive(),
  messageTemplateId: z.number().int().positive(),
  contactGroupId: z.number().int().positive().nullable().optional(),
  contactIds: z.array(z.number().int().positive()).optional(),
  scheduledAt: z.string().trim().nullable().optional(),
  mediaType: z.enum(['none', 'image', 'video', 'audio']).optional().default('none'),
  mediaUrl: z.string().trim().max(1000).nullable().optional(),
  mediaMime: z.string().trim().max(80).nullable().optional(),
  mediaFilename: z.string().trim().max(255).nullable().optional(),
  mediaDurationSec: z.number().nonnegative().nullable().optional(),
});

const createFromExcelSchema = z.object({
  name: z.string().trim().min(2).max(200),
  whatsappAccountId: z.number().int().positive(),
  messageTemplateId: z.number().int().positive().nullable().optional(),
  messageText: z.string().trim().min(1).max(4000).optional(),
  messageColumn: z.string().trim().max(120).nullable().optional(),
  rows: z.array(z.record(z.any())).min(1).max(5000),
  sendNow: z.boolean().default(true),
  targetScope: z.string().trim().max(64).nullable().optional(),
  scheduledAt: z.string().trim().nullable().optional(),
  mediaType: z.enum(['none', 'image', 'video', 'audio']).optional().default('none'),
  mediaUrl: z.string().trim().max(1000).nullable().optional(),
  mediaMime: z.string().trim().max(80).nullable().optional(),
  mediaFilename: z.string().trim().max(255).nullable().optional(),
  mediaDurationSec: z.number().nonnegative().nullable().optional(),
});

export function renderTemplateBody(templateBody, contact = {}) {
  const custom = contact.custom_data || {};
  const map = {
    full_name: contact.full_name || '',
    FullName: contact.full_name || '',
    name: contact.full_name || '',
    mobile_number: contact.mobile_number || '',
    MobileNumber: contact.mobile_number || '',
    phone: contact.mobile_number || '',
    email: contact.email || '',
    ...custom,
  };
  const normMap = {};
  Object.entries(map).forEach(([k, v]) => {
    const rawKey = String(k).trim();
    normMap[rawKey.toLowerCase()] = v;
    normMap[rawKey.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')] = v;
  });
  return String(templateBody || '').replace(/\{([a-zA-Z0-9_ ]+)\}/g, (_match, key) => {
    if (map[key] !== undefined && map[key] !== null) return String(map[key]);
    const trimmed = String(key).trim();
    const lower = trimmed.toLowerCase();
    if (normMap[lower] !== undefined && normMap[lower] !== null) return String(normMap[lower]);
    const snake = trimmed
      .replace(/([A-Z])/g, '_$1')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (normMap[snake] !== undefined && normMap[snake] !== null) return String(normMap[snake]);
    return '';
  });
}

/**
 * @openapi
 * /campaigns:
 *   get:
 *     tags: [Campaigns]
 *     summary: List bulk WhatsApp campaigns
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Campaigns list }
 *   post:
 *     tags: [Campaigns]
 *     summary: Create a campaign excluding opted-out contacts
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Campaign created }
 * /campaigns/{id}/preview:
 *   post:
 *     tags: [Campaigns]
 *     summary: Preview rendered campaign messages
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Preview messages }
 * /campaigns/{id}/send:
 *   post:
 *     tags: [Campaigns]
 *     summary: Execute campaign sending with cap and opt-out checks
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *       - in: header
 *         name: x-send-verify-token
 *         required: false
 *         schema: { type: string }
 *     responses:
 *       200: { description: Campaign processed }
 * /campaigns/{id}/pause:
 *   post:
 *     tags: [Campaigns]
 *     summary: Pause a running campaign
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Campaign paused }
 * /campaigns/{id}/resume:
 *   post:
 *     tags: [Campaigns]
 *     summary: Resume a paused campaign
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *       - in: header
 *         name: x-send-verify-token
 *         required: false
 *         schema: { type: string }
 *     responses:
 *       200: { description: Campaign resumed }
 * /campaigns/{id}/retry:
 *   post:
 *     tags: [Campaigns]
 *     summary: Retry failed campaign recipients
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *       - in: header
 *         name: x-send-verify-token
 *         required: false
 *         schema: { type: string }
 *     responses:
 *       200: { description: Retried failed messages }
 * /campaigns/from-excel:
 *   post:
 *     tags: [Campaigns]
 *     summary: Create and optionally send or schedule a campaign from Excel rows
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: header
 *         name: x-send-verify-token
 *         required: false
 *         schema: { type: string }
 *     responses:
 *       201: { description: Draft Excel campaign created }
 *       202: { description: Excel campaign queued or scheduled }
 * /campaigns/{id}/schedule:
 *   patch:
 *     tags: [Campaigns]
 *     summary: Reschedule a campaign
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *       - in: header
 *         name: x-send-verify-token
 *         required: false
 *         schema: { type: string }
 *     responses:
 *       200: { description: Campaign rescheduled }
 * /campaigns/{id}/cancel:
 *   post:
 *     tags: [Campaigns]
 *     summary: Cancel a campaign and pending recipients
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Campaign cancelled }
 * /campaigns/{id}/report:
 *   get:
 *     tags: [Campaigns]
 *     summary: Get campaign delivery report per recipient
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Campaign report }
 */
const campaignsListQuerySchema = listQuerySchema(['id', 'name', 'status', 'total_recipients', 'sent_count', 'created_at'], 'id');
const scheduleBodySchema = z.object({ scheduledAt: z.string().nullable().optional() }).passthrough();
const mediaSigBodySchema = z.object({ mime: z.string().max(120).optional(), size: z.coerce.number().optional() }).passthrough();
const emptyPassthroughSchema = z.object({}).passthrough();

router.post(
  '/process-scheduled',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CAMPAIGNS),
  requirePermission(PERMISSIONS.CAMPAIGNS_VIEW),
  validate({ noInput: true }),
  async (req, res, next) => {
    try {
      const result = await runDueScheduledCatchup({ force: true });
      return sendSuccess(res, {
        message: 'Scheduled catchup checked.',
        data: result,
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  '/',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CAMPAIGNS),
  requirePermission(PERMISSIONS.CAMPAIGNS_VIEW),
  validate({ query: campaignsListQuerySchema }),
  async (req, res, next) => {
    try {
      const lp = parseListQuery(req, {
        sortMap: {
          id: 'c.id',
          name: 'c.name',
          status: 'c.status',
          total_recipients: 'c.total_recipients',
          sent_count: 'c.sent_count',
          failed_count: 'c.failed_count',
          created_at: 'c.created_at',
        },
        defaultSort: 'id',
        defaultLimit: 50,
      });
      const params = [req.tenantId];
      let where = 'c.client_id = $1';
      if (lp.q) {
        params.push(`%${lp.q}%`);
        where += ` AND (c.name ILIKE $${params.length} OR mt.name ILIKE $${params.length} OR wa.label ILIKE $${params.length})`;
      }
      const paginated = wantsPagination(req) || !!lp.q;
      const orderBy = buildOrderBy(lp.sortExpr, lp.sortOrder, 'c.id DESC');

      if (paginated) {
        const countRes = await query(
          `SELECT COUNT(*)::int AS total FROM campaigns c
           JOIN whatsapp_accounts wa ON wa.id = c.whatsapp_account_id
           LEFT JOIN message_templates mt ON mt.id = c.message_template_id
           WHERE ${where}`,
          params
        );
        const rowsRes = await query(
          `SELECT c.*, wa.label AS account_label, mt.name AS template_name
           FROM campaigns c
           JOIN whatsapp_accounts wa ON wa.id = c.whatsapp_account_id
           LEFT JOIN message_templates mt ON mt.id = c.message_template_id
           WHERE ${where}${orderBy} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, lp.limit, lp.offset]
        );
        return sendSuccess(res, {
          message: 'Campaigns retrieved.',
          data: paginatedData(rowsRes.rows, countRes.rows[0]?.total, lp),
        });
      }

      const listRes = await query(
        `SELECT c.*, wa.label AS account_label, mt.name AS template_name
         FROM campaigns c
         JOIN whatsapp_accounts wa ON wa.id = c.whatsapp_account_id
         LEFT JOIN message_templates mt ON mt.id = c.message_template_id
         WHERE c.client_id = $1
         ORDER BY c.id DESC`,
        [req.tenantId]
      );
      return sendSuccess(res, { message: 'Campaigns retrieved.', data: listRes.rows });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CAMPAIGNS),
  requirePermission(PERMISSIONS.CAMPAIGNS_ADD),
  validate({ body: createCampaignSchema }),
  async (req, res, next) => {
    try {
      const payload = createCampaignSchema.parse(req.body);
      const media = validateMediaFields(payload);
      const created = await withTransaction(async (tx) => {
        const [accRes, tplRes] = await Promise.all([
          tx.query(`SELECT id FROM whatsapp_accounts WHERE ${WHATSAPP_SENDER_SCOPE_SQL}`, [payload.whatsappAccountId, req.tenantId, canUsePlatformWhatsapp(req.auth?.role)]),
          tx.query(`SELECT id, body FROM message_templates WHERE id = $1 AND (client_id = $2 OR (client_id IS NULL AND is_premade = TRUE)) AND deleted_at IS NULL AND is_active = TRUE`, [payload.messageTemplateId, req.tenantId]),
        ]);
        if (accRes.rowCount === 0) throw new AppError('WhatsApp account not found.', { statusCode: 404, code: 'WHATSAPP_NOT_FOUND' });
        if (tplRes.rowCount === 0) throw new AppError('Message template not found.', { statusCode: 404, code: 'TEMPLATE_NOT_FOUND' });
        await assertStaffWhatsappAccountAccess(req, payload.whatsappAccountId, tx);

        let contactsRes;
        if (payload.contactGroupId) {
          contactsRes = await tx.query(
            `SELECT ct.id, ct.mobile_number, ct.full_name, ct.custom_data, ct.is_opted_out
             FROM contact_group_members cgm
             JOIN contacts ct ON ct.id = cgm.contact_id
             WHERE cgm.client_id = $1 AND cgm.group_id = $2 AND ct.deleted_at IS NULL AND ct.is_active = TRUE`,
            [req.tenantId, payload.contactGroupId]
          );
        } else if (payload.contactIds?.length) {
          contactsRes = await tx.query(
            `SELECT id, mobile_number, full_name, custom_data, is_opted_out
             FROM contacts WHERE client_id = $1 AND id = ANY($2::bigint[]) AND deleted_at IS NULL AND is_active = TRUE`,
            [req.tenantId, payload.contactIds]
          );
        } else {
          contactsRes = await tx.query(
            `SELECT id, mobile_number, full_name, custom_data, is_opted_out
             FROM contacts WHERE client_id = $1 AND deleted_at IS NULL AND is_active = TRUE`,
            [req.tenantId]
          );
        }

        // Automatically exclude opted-out contacts (Assignment Section 14)
        const eligible = contactsRes.rows.filter((c) => !c.is_opted_out);
        const excludedOptedOut = contactsRes.rows.length - eligible.length;
        if (contactsRes.rows.length > 0 && eligible.length === 0) {
          throw new AppError('All selected contacts have opted out (DND).', {
            statusCode: 400,
            code: 'ALL_RECIPIENTS_OPTED_OUT',
            details: { excludedOptedOut },
          });
        }
        const campIns = await tx.query(
          `INSERT INTO campaigns (client_id, whatsapp_account_id, message_template_id, contact_group_id, name, status, total_recipients, media_type, media_url, media_mime, media_filename, media_duration_sec, created_by)
           VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
          [
            req.tenantId,
            payload.whatsappAccountId,
            payload.messageTemplateId,
            payload.contactGroupId || null,
            payload.name,
            eligible.length,
            media.mediaType,
            media.mediaUrl,
            media.mediaMime,
            media.mediaFilename,
            media.mediaDurationSec,
            req.auth.userId,
          ]
        );
        const campaign = campIns.rows[0];

        const templateBody = tplRes.rows[0].body;
        for (const c of eligible) {
          await tx.query(
            `INSERT INTO campaign_recipients (client_id, campaign_id, contact_id, mobile_number, rendered_message, status)
             VALUES ($1, $2, $3, $4, $5, 'pending')
             ON CONFLICT (client_id, campaign_id, contact_id) DO NOTHING`,
            [req.tenantId, campaign.id, c.id, c.mobile_number, renderTemplateBody(templateBody, c)]
          );
        }
        return { ...campaign, excludedOptedOut: contactsRes.rows.length - eligible.length };
      });

      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'CAMPAIGN_CREATED',
        entityType: 'campaign',
        entityId: Number(created.id),
        metadata: { totalRecipients: created.total_recipients },
        req,
      });

      return sendSuccess(res, { statusCode: 201, message: 'Campaign created.', data: created });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/from-excel',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CAMPAIGNS),
  requirePermission(PERMISSIONS.CAMPAIGNS_ADD),
  validate({ body: createFromExcelSchema }),
  async (req, res, next) => {
    try {
      const payload = createFromExcelSchema.parse(req.body);
      const media = validateMediaFields(payload);
      const scheduledDate = parseScheduledAt(payload.scheduledAt);
      if (!payload.messageTemplateId && !payload.messageText && !payload.messageColumn) {
        throw new AppError('Please provide a message template, message text, or Excel message column.', {
          statusCode: 400,
          code: 'MESSAGE_REQUIRED',
        });
      }
      // sendNow queues real WhatsApp sends — require campaigns:send on top of
      // campaigns:add so staff cannot bypass the Send permission via API.
      if (
        payload.sendNow &&
        req.auth?.role !== 'super_admin' &&
        !(req.auth?.permissions || []).includes(PERMISSIONS.CAMPAIGNS_SEND)
      ) {
        throw new AppError("You don't have permission to send campaigns. Contact your workspace administrator to request access.", {
          statusCode: 403,
          code: 'FORBIDDEN_PERMISSION',
        });
      }

      const accRes = await query(
        `SELECT id FROM whatsapp_accounts WHERE ${WHATSAPP_SENDER_SCOPE_SQL}`,
        [payload.whatsappAccountId, req.tenantId, canUsePlatformWhatsapp(req.auth?.role)]
      );
      if (accRes.rowCount === 0) {
        throw new AppError('WhatsApp account not found.', { statusCode: 404, code: 'WHATSAPP_NOT_FOUND' });
      }
      await assertStaffWhatsappAccountAccess(req, payload.whatsappAccountId);

      if (payload.sendNow || scheduledDate) {
        await assertSendVerified(req, 'campaign_from_excel', {
          whatsappAccountId: payload.whatsappAccountId,
          targetScope: payload.targetScope ?? null,
        });
      }

      let templateId = payload.messageTemplateId ? Number(payload.messageTemplateId) : null;
      let templateBody = payload.messageText || '';

      if (templateId) {
        const tplRes = await query(
          `SELECT id, body FROM message_templates WHERE id = $1 AND (client_id = $2 OR (client_id IS NULL AND is_premade = TRUE)) AND deleted_at IS NULL AND is_active = TRUE`,
          [templateId, req.tenantId]
        );
        if (tplRes.rowCount === 0) {
          throw new AppError('Message template not found.', { statusCode: 404, code: 'TEMPLATE_NOT_FOUND' });
        }
        templateBody = payload.messageText || tplRes.rows[0].body;
      } else if (payload.messageColumn) {
        templateBody = '';
      }

      const created = await withTransaction(async (tx) => {
        if (!templateId && !payload.messageColumn) {
          const placeholders = Array.from(
            new Set((templateBody.match(/\{([a-zA-Z0-9_ ]+)\}/g) || []).map((m) => m.slice(1, -1).trim()))
          );
          const tplIns = await tx.query(
            `INSERT INTO message_templates (client_id, name, body, placeholders, is_active, created_by)
             VALUES ($1, $2, $3, $4::jsonb, TRUE, $5)
             RETURNING id`,
            [req.tenantId, `${payload.name} (Excel)`, templateBody, JSON.stringify(placeholders), req.auth.userId]
          );
          templateId = Number(tplIns.rows[0].id);
        }
        const contactsLookup = await tx.query(
          `SELECT id, mobile_number, is_opted_out, deleted_at FROM contacts WHERE client_id = $1`,
          [req.tenantId]
        );
        const byDigits = new Map();
        contactsLookup.rows.forEach((ct) => {
          const d = digitsOnly(ct.mobile_number);
          if (d) {
            for (const key of phoneLookupKeys(d)) {
              byDigits.set(key, ct);
            }
          }
        });

        const preparedRecipients = [];
        let skippedNoPhone = 0;
        let skippedOptedOut = 0;
        const seenContactIds = new Set();

        for (const row of payload.rows) {
          const rawPhone =
            row.mobile_number ??
            row.mobile ??
            row.phone ??
            row.phone_number ??
            row.whatsapp ??
            row.whatsapp_number ??
            row.contact_number ??
            row.Phone ??
            row.Mobile ??
            row['Phone Number'] ??
            row['Mobile Number'] ??
            '';
          const digits = digitsOnly(rawPhone);
          if (!digits || digits.length < 8) {
            skippedNoPhone += 1;
            continue;
          }

          const combinedParts = [
            row.first_name || row['First name'] || row['First Name'],
            row.middle_name || row['Middle name'] || row['Middle Name'],
            row.last_name || row['Last name'] || row['Last Name'],
          ]
            .map((s) => String(s || '').trim())
            .filter(Boolean)
            .join(' ');
          const fullName = String(
            row.full_name || row.name || row.guest_name || row.Name || row['Full Name'] || combinedParts || digits
          )
            .trim()
            .slice(0, 120);

          let contactRow = phoneLookupKeys(digits).map((k) => byDigits.get(k)).find(Boolean) || null;
          let contactId;

          if (contactRow) {
            if (contactRow.is_opted_out) {
              skippedOptedOut += 1;
              continue;
            }
            contactId = Number(contactRow.id);
            if (contactRow.deleted_at) {
              await tx.query(
                `UPDATE contacts SET deleted_at = NULL, is_active = TRUE, updated_at = NOW() WHERE id = $1 AND client_id = $2`,
                [contactId, req.tenantId]
              );
              contactRow.deleted_at = null;
            }
          } else {
            const ins = await tx.query(
              `INSERT INTO contacts (client_id, mobile_number, full_name, custom_data, consent_given, consent_at, created_by)
               VALUES ($1, $2, $3, $4::jsonb, TRUE, NOW(), $5)
               RETURNING id, mobile_number, is_opted_out, deleted_at`,
              [req.tenantId, digits, fullName, JSON.stringify(row), req.auth.userId]
            );
            contactRow = ins.rows[0];
            contactId = Number(contactRow.id);
            for (const key of phoneLookupKeys(digits)) {
              byDigits.set(key, contactRow);
            }
          }

          if (seenContactIds.has(contactId)) continue;
          seenContactIds.add(contactId);

          const rawMsgSource = payload.messageColumn ? String(row[payload.messageColumn] ?? '').trim() : templateBody;
          if (payload.messageColumn && !rawMsgSource) {
            throw new AppError(`Row ${row._rowNumber || ''} is missing a message in column "${payload.messageColumn}".`, {
              statusCode: 400,
              code: 'VALIDATION_ERROR',
              field: 'messageColumn',
            });
          }
          const rendered = renderTemplateBody(rawMsgSource, {
            full_name: fullName,
            mobile_number: contactRow.mobile_number || digits,
            custom_data: row,
          });
          preparedRecipients.push({
            contactId,
            mobileNumber: contactRow.mobile_number || digits,
            renderedMessage: rendered,
          });
        }

        if (preparedRecipients.length === 0) {
          const code = skippedOptedOut > 0 && skippedNoPhone === 0 ? 'ALL_RECIPIENTS_OPTED_OUT' : 'NO_VALID_RECIPIENTS';
          const msg =
            skippedOptedOut > 0 && skippedNoPhone === 0
              ? 'All selected contacts have opted out (DND).'
              : skippedOptedOut > 0 && skippedNoPhone > 0
                ? `${skippedOptedOut} recipient(s) opted out and ${skippedNoPhone} row(s) missing a valid phone number.`
                : 'No valid phone numbers found in the uploaded file.';
          throw new AppError(msg, {
            statusCode: 400,
            code,
            details: { skippedOptedOut, skippedNoPhone },
          });
        }

        const campIns = await tx.query(
          `INSERT INTO campaigns (client_id, whatsapp_account_id, message_template_id, contact_group_id, name, status, total_recipients, media_type, media_url, media_mime, media_filename, media_duration_sec, created_by)
           VALUES ($1, $2, $3, NULL, $4, 'pending', $5, $6, $7, $8, $9, $10, $11)
           RETURNING *`,
          [
            req.tenantId,
            payload.whatsappAccountId,
            templateId,
            payload.name,
            preparedRecipients.length,
            media.mediaType,
            media.mediaUrl,
            media.mediaMime,
            media.mediaFilename,
            media.mediaDurationSec,
            req.auth.userId,
          ]
        );
        const campaign = campIns.rows[0];

        for (const rec of preparedRecipients) {
          await tx.query(
            `INSERT INTO campaign_recipients (client_id, campaign_id, contact_id, mobile_number, rendered_message, status)
             VALUES ($1, $2, $3, $4, $5, 'pending')
             ON CONFLICT (client_id, campaign_id, contact_id) DO NOTHING`,
            [req.tenantId, campaign.id, rec.contactId, rec.mobileNumber, rec.renderedMessage]
          );
        }

        return { ...campaign, skippedNoPhone, skippedOptedOut };
      });

      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'CAMPAIGN_CREATED_FROM_EXCEL',
        entityType: 'campaign',
        entityId: Number(created.id),
        metadata: { totalRecipients: created.total_recipients },
        req,
      });

      if (payload.sendNow || scheduledDate) {
        const campId = Number(created.id);
        const { pendingCount } = await validateCampaignBeforeEnqueue({ campId, tenantId: req.tenantId });
        const delayMs = scheduledDate ? Math.max(0, scheduledDate.getTime() - Date.now()) : 0;
        const nextStatus = scheduledDate ? 'scheduled' : 'processing';
        const jobPayload = {
          campId,
          tenantId: req.tenantId,
          actorType: req.auth.actorType,
          actorId: req.auth.userId,
        };
        let queueInfo;
        try {
          queueInfo = await enqueueJob({
            queueName: QUEUE_NAMES.CAMPAIGN_SEND,
            jobName: scheduledDate ? `campaign-sched-${campId}` : `campaign-${campId}`,
            payload: jobPayload,
            fallbackRunner: processCampaignSend,
            jobOpts: scheduledDate ? { delay: delayMs, jobId: `camp-sched-${campId}-${Date.now()}` } : {},
          });
          await query(
            `UPDATE campaigns
             SET status = $3,
                 scheduled_at = $4,
                 bullmq_job_id = $5,
                 started_at = CASE WHEN $6::boolean THEN COALESCE(started_at, NOW()) ELSE started_at END,
                 updated_at = NOW()
             WHERE id = $1 AND client_id = $2`,
            [campId, req.tenantId, nextStatus, scheduledDate ? scheduledDate.toISOString() : null, queueInfo.bullJobId || null, nextStatus === 'processing']
          );
        } catch (enqueueErr) {
          await query(
            `UPDATE campaigns SET status = 'paused', failure_reason = $3, updated_at = NOW() WHERE id = $1 AND client_id = $2`,
            [campId, req.tenantId, String(enqueueErr?.message || 'Failed to queue campaign.').slice(0, 500)]
          ).catch(() => {});
          throw enqueueErr;
        }
        return sendSuccess(res, {
          statusCode: 202,
          message: scheduledDate
            ? `Excel campaign scheduled for ${scheduledDate.toISOString()} (${pendingCount} recipients).`
            : `Excel campaign queued for background sending (${pendingCount} recipients).`,
          data: { ...created, ...queueInfo, campaignId: campId, status: nextStatus, scheduledAt: scheduledDate?.toISOString() || null, pendingCount },
        });
      }

      return sendSuccess(res, {
        statusCode: 201,
        message: `Excel campaign created (${created.total_recipients} recipients).`,
        data: created,
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/:id/preview',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CAMPAIGNS),
  requirePermission(PERMISSIONS.CAMPAIGNS_VIEW),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const campId = Number(req.params.id);
      const [recRes, allRes] = await Promise.all([
        query(
          `SELECT cr.contact_id, cr.mobile_number, cr.rendered_message, cr.status, ct.full_name
           FROM campaign_recipients cr
           JOIN contacts ct ON ct.id = cr.contact_id
           WHERE cr.campaign_id = $1 AND cr.client_id = $2
           ORDER BY cr.id ASC LIMIT 25`,
          [campId, req.tenantId]
        ),
        query(
          `SELECT cr.rendered_message FROM campaign_recipients cr
           WHERE cr.campaign_id = $1 AND cr.client_id = $2`,
          [campId, req.tenantId]
        ),
      ]);
      const placeholderCounts = new Map();
      for (const row of allRes.rows) {
        const matches = String(row.rendered_message || '').match(/\{([a-zA-Z0-9_]+)\}/g) || [];
        const uniqueInRow = new Set(matches.map((m) => m.slice(1, -1)));
        for (const key of uniqueInRow) {
          placeholderCounts.set(key, (placeholderCounts.get(key) || 0) + 1);
        }
      }
      const unresolvedPlaceholders = Array.from(placeholderCounts.entries()).map(([placeholder, affectedCount]) => ({
        placeholder,
        affectedCount,
      }));
      return sendSuccess(res, {
        message: 'Campaign preview retrieved.',
        data: recRes.rows,
        meta: { unresolvedPlaceholders },
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/:id/send',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CAMPAIGNS),
  requirePermission(PERMISSIONS.CAMPAIGNS_SEND),
  idempotency({ ttl: 86400 }),
  validate({ params: idParamSchema, body: scheduleBodySchema }),
  async (req, res, next) => {
    try {
      const campId = Number(req.params.id);
      const scheduledDate = parseScheduledAt(req.body?.scheduledAt);
      const { campaign, pendingCount } = await validateCampaignBeforeEnqueue({ campId, tenantId: req.tenantId });
      await assertStaffWhatsappAccountAccess(req, campaign.whatsapp_account_id);
      if (['completed', 'cancelled'].includes(String(campaign.status || '').toLowerCase())) {
        throw new AppError(`Cannot send a campaign that is already ${campaign.status}.`, {
          statusCode: 409,
          code: 'INVALID_CAMPAIGN_STATUS',
        });
      }
      await assertSendVerified(req, scheduledDate ? 'campaign_schedule' : 'campaign_send', {
        targetId: campId,
        whatsappAccountId: campaign.whatsapp_account_id,
      });
      if (campaign.bullmq_job_id) {
        await removeDelayedJob(QUEUE_NAMES.CAMPAIGN_SEND, campaign.bullmq_job_id);
      }
      const delayMs = scheduledDate ? Math.max(0, scheduledDate.getTime() - Date.now()) : 0;
      const nextStatus = scheduledDate ? 'scheduled' : 'processing';
      const jobPayload = {
        campId,
        tenantId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
      };
      let queueInfo;
      try {
        queueInfo = await enqueueJob({
          queueName: QUEUE_NAMES.CAMPAIGN_SEND,
          jobName: scheduledDate ? `campaign-sched-${campId}` : `campaign-${campId}`,
          payload: jobPayload,
          fallbackRunner: processCampaignSend,
          jobOpts: scheduledDate ? { delay: delayMs, jobId: `camp-sched-${campId}-${Date.now()}` } : {},
        });
        await query(
          `UPDATE campaigns
           SET status = $3,
               scheduled_at = $4,
               bullmq_job_id = $5,
               started_at = CASE WHEN $6::boolean THEN COALESCE(started_at, NOW()) ELSE started_at END,
               updated_at = NOW()
           WHERE id = $1 AND client_id = $2`,
          [campId, req.tenantId, nextStatus, scheduledDate ? scheduledDate.toISOString() : null, queueInfo.bullJobId || null, nextStatus === 'processing']
        );
      } catch (enqueueErr) {
        await query(
          `UPDATE campaigns SET status = 'paused', failure_reason = $3, updated_at = NOW() WHERE id = $1 AND client_id = $2`,
          [campId, req.tenantId, String(enqueueErr?.message || 'Failed to queue campaign.').slice(0, 500)]
        ).catch(() => {});
        throw enqueueErr;
      }
      return sendSuccess(res, {
        statusCode: 202,
        message: scheduledDate
          ? `Campaign scheduled for ${scheduledDate.toISOString()} (${pendingCount} recipients).`
          : `Campaign queued for background sending (${pendingCount} recipients).`,
        data: { ...queueInfo, campaignId: campId, status: nextStatus, scheduledAt: scheduledDate?.toISOString() || null, pendingCount },
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post('/:id/pause', authenticate, requireTenant, requireModule(MODULE_KEYS.CAMPAIGNS), requirePermission(PERMISSIONS.CAMPAIGNS_EDIT), validate({ params: idParamSchema }), async (req, res, next) => {
  try {
    const campId = Number(req.params.id);
    const curRes = await query(`SELECT whatsapp_account_id FROM campaigns WHERE id = $1 AND client_id = $2`, [campId, req.tenantId]);
    if (curRes.rowCount === 0) throw new AppError('Campaign not found.', { statusCode: 404, code: 'CAMPAIGN_NOT_FOUND' });
    await assertStaffWhatsappAccountAccess(req, curRes.rows[0].whatsapp_account_id);
    await query(`UPDATE campaigns SET status = 'paused', updated_at = NOW() WHERE id = $1 AND client_id = $2`, [campId, req.tenantId]);
    await recordAuditLog({
      clientId: req.tenantId,
      actorType: req.auth.actorType,
      actorId: req.auth.userId,
      action: 'CAMPAIGN_PAUSED',
      entityType: 'campaign',
      entityId: campId,
      req,
    });
    return sendSuccess(res, { message: 'Campaign paused.' });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/resume', authenticate, requireTenant, requireModule(MODULE_KEYS.CAMPAIGNS), requirePermission(PERMISSIONS.CAMPAIGNS_SEND), validate({ params: idParamSchema }), async (req, res, next) => {
  try {
    const campId = Number(req.params.id);
    const { campaign, pendingCount } = await validateCampaignBeforeEnqueue({ campId, tenantId: req.tenantId });
    await assertStaffWhatsappAccountAccess(req, campaign.whatsapp_account_id);
    await assertSendVerified(req, 'campaign_resume', {
      targetId: campId,
      whatsappAccountId: campaign.whatsapp_account_id,
    });
    await query(
      `UPDATE campaigns SET status = 'processing', updated_at = NOW() WHERE id = $1 AND client_id = $2`,
      [campId, req.tenantId]
    );
    const jobPayload = {
      campId,
      tenantId: req.tenantId,
      actorType: req.auth.actorType,
      actorId: req.auth.userId,
    };
    let queueInfo;
    try {
      queueInfo = await enqueueJob({
        queueName: QUEUE_NAMES.CAMPAIGN_SEND,
        jobName: `campaign-resume-${campId}`,
        payload: jobPayload,
        fallbackRunner: processCampaignSend,
      });
    } catch (enqueueErr) {
      await query(
        `UPDATE campaigns SET status = 'paused', failure_reason = $3, updated_at = NOW() WHERE id = $1 AND client_id = $2`,
        [campId, req.tenantId, String(enqueueErr?.message || 'Failed to queue campaign resume.').slice(0, 500)]
      ).catch(() => {});
      throw enqueueErr;
    }
    return sendSuccess(res, {
      statusCode: 202,
      message: `Campaign resume queued (${pendingCount} remaining recipients).`,
      data: { ...queueInfo, campaignId: campId, status: 'processing', pendingCount },
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/retry', authenticate, requireTenant, requireModule(MODULE_KEYS.CAMPAIGNS), requirePermission(PERMISSIONS.CAMPAIGNS_SEND), validate({ params: idParamSchema }), async (req, res, next) => {
  try {
    const campId = Number(req.params.id);
    const campRes = await query(
      `SELECT c.*, wa.status AS wa_status, wa.daily_cap,
              CASE WHEN wa.last_activity_at IS NOT NULL AND wa.last_activity_at::date < CURRENT_DATE THEN 0 ELSE wa.messages_sent_today END AS messages_sent_today
       FROM campaigns c JOIN whatsapp_accounts wa ON wa.id = c.whatsapp_account_id
       WHERE c.id = $1 AND c.client_id = $2`,
      [campId, req.tenantId]
    );
    if (campRes.rowCount === 0) throw new AppError('Campaign not found.', { statusCode: 404, code: 'CAMPAIGN_NOT_FOUND' });
    const campaign = campRes.rows[0];
    await assertStaffWhatsappAccountAccess(req, campaign.whatsapp_account_id);
    await query(`UPDATE whatsapp_accounts SET messages_sent_today = 0 WHERE id = $1 AND last_activity_at IS NOT NULL AND last_activity_at::date < CURRENT_DATE`, [campaign.whatsapp_account_id]);
    const failedRes = await query(
      `SELECT COUNT(*)::int AS cnt
       FROM campaign_recipients cr
       JOIN contacts ct ON ct.id = cr.contact_id
       WHERE cr.campaign_id = $1 AND cr.client_id = $2 AND cr.status = 'failed' AND ct.is_opted_out = FALSE`,
      [campId, req.tenantId]
    );
    const failedCount = Number(failedRes.rows[0]?.cnt || 0);
    if (failedCount === 0) {
      return sendSuccess(res, { message: 'No failed recipients to retry.', data: { retriedSent: 0 } });
    }

    const { pendingCount } = await validateCampaignBeforeEnqueue({ campId, tenantId: req.tenantId });
    await assertSendVerified(req, 'campaign_retry', {
      targetId: campId,
      whatsappAccountId: campaign.whatsapp_account_id,
    });
    const queueInfo = await enqueueJob({
      queueName: QUEUE_NAMES.CAMPAIGN_SEND,
      jobName: `campaign-retry-${campId}`,
      payload: { campId, tenantId: req.tenantId, actorType: req.auth.actorType, actorId: req.auth.userId },
      fallbackRunner: processCampaignSend,
    });

    await recordAuditLog({
      clientId: req.tenantId,
      actorType: req.auth.actorType,
      actorId: req.auth.userId,
      action: 'CAMPAIGN_RETRIED',
      entityType: 'campaign',
      entityId: campId,
      metadata: { retriedQueued: failedCount, pendingCount, ...queueInfo },
      req,
    });
    return sendSuccess(res, {
      statusCode: 202,
      message: `Retry queued for ${failedCount} failed recipient(s).`,
      data: { ...queueInfo, campaignId: campId, retriedQueued: failedCount },
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/cancel', authenticate, requireTenant, requireModule(MODULE_KEYS.CAMPAIGNS), requirePermission(PERMISSIONS.CAMPAIGNS_EDIT), validate({ params: idParamSchema }), async (req, res, next) => {
  try {
    const campId = Number(req.params.id);
    const curRes = await query(`SELECT bullmq_job_id, whatsapp_account_id FROM campaigns WHERE id = $1 AND client_id = $2`, [campId, req.tenantId]);
    if (curRes.rowCount === 0) throw new AppError('Campaign not found.', { statusCode: 404, code: 'CAMPAIGN_NOT_FOUND' });
    await assertStaffWhatsappAccountAccess(req, curRes.rows[0].whatsapp_account_id);
    if (curRes.rows[0]?.bullmq_job_id) {
      await removeDelayedJob(QUEUE_NAMES.CAMPAIGN_SEND, curRes.rows[0].bullmq_job_id);
    }
    await query(`UPDATE campaigns SET status = 'cancelled', bullmq_job_id = NULL, updated_at = NOW() WHERE id = $1 AND client_id = $2`, [campId, req.tenantId]);
    await query(`UPDATE campaign_recipients SET status = 'cancelled', updated_at = NOW() WHERE campaign_id = $1 AND client_id = $2 AND status = 'pending'`, [campId, req.tenantId]);
    await recordAuditLog({
      clientId: req.tenantId,
      actorType: req.auth.actorType,
      actorId: req.auth.userId,
      action: 'CAMPAIGN_CANCELLED',
      entityType: 'campaign',
      entityId: campId,
      req,
    });
    return sendSuccess(res, { message: 'Campaign cancelled.' });
  } catch (err) {
    return next(err);
  }
});

router.patch('/:id/schedule', authenticate, requireTenant, requireModule(MODULE_KEYS.CAMPAIGNS), requirePermission(PERMISSIONS.CAMPAIGNS_SEND), validate({ params: idParamSchema, body: scheduleBodySchema }), async (req, res, next) => {
  try {
    const campId = Number(req.params.id);
    const scheduledDate = parseScheduledAt(req.body?.scheduledAt);
    if (!scheduledDate) {
      throw new AppError('Please provide a valid future scheduledAt time.', {
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        field: 'scheduledAt',
      });
    }
    const curRes = await query(`SELECT id, status, bullmq_job_id, whatsapp_account_id FROM campaigns WHERE id = $1 AND client_id = $2`, [campId, req.tenantId]);
    if (curRes.rowCount === 0) {
      throw new AppError('Campaign not found.', { statusCode: 404, code: 'CAMPAIGN_NOT_FOUND' });
    }
    await assertStaffWhatsappAccountAccess(req, curRes.rows[0].whatsapp_account_id);
    await assertSendVerified(req, 'campaign_reschedule', {
      targetId: campId,
      whatsappAccountId: curRes.rows[0].whatsapp_account_id,
    });
    if (curRes.rows[0].bullmq_job_id) {
      await removeDelayedJob(QUEUE_NAMES.CAMPAIGN_SEND, curRes.rows[0].bullmq_job_id);
    }
    const delayMs = Math.max(0, scheduledDate.getTime() - Date.now());
    const queueInfo = await enqueueJob({
      queueName: QUEUE_NAMES.CAMPAIGN_SEND,
      jobName: `campaign-sched-${campId}`,
      payload: { campId, tenantId: req.tenantId, actorType: req.auth.actorType, actorId: req.auth.userId },
      fallbackRunner: processCampaignSend,
      jobOpts: { delay: delayMs, jobId: `camp-sched-${campId}-${Date.now()}` },
    });
    await query(
      `UPDATE campaigns SET status = 'scheduled', scheduled_at = $3, bullmq_job_id = $4, updated_at = NOW() WHERE id = $1 AND client_id = $2`,
      [campId, req.tenantId, scheduledDate.toISOString(), queueInfo.bullJobId || null]
    );
    return sendSuccess(res, {
      message: 'Campaign rescheduled.',
      data: { campaignId: campId, status: 'scheduled', scheduledAt: scheduledDate.toISOString(), bullJobId: queueInfo.bullJobId || null },
    });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/media/signature',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CAMPAIGNS),
  requirePermission(PERMISSIONS.CAMPAIGNS_ADD),
  validate({ body: mediaSigBodySchema }),
  async (req, res, next) => {
    try {
      const mime = String(req.body?.mime || '').toLowerCase();
      const size = Number(req.body?.size || 0);
      let mediaType = null;
      for (const [type, cfg] of Object.entries(MEDIA_MIMES)) {
        if (cfg.mimes.has(mime)) {
          mediaType = type;
          break;
        }
      }
      if (!mediaType) {
        throw new AppError('Unsupported media type. Allowed: JPEG/PNG/WebP images, MP4/WebM/MOV video, MP3/M4A/OGG/WAV audio.', {
          statusCode: 400,
          code: 'VALIDATION_ERROR',
          field: 'media',
        });
      }
      const cfg = MEDIA_MIMES[mediaType];
      if (!Number.isFinite(size) || size <= 0 || size > cfg.maxBytes) {
        throw new AppError(`File too large. Max allowed size for ${mediaType} is ${Math.round(cfg.maxBytes / (1024 * 1024))} MB.`, {
          statusCode: 400,
          code: 'VALIDATION_ERROR',
          field: 'media',
        });
      }
      if (!isCloudinaryEnabled()) {
        throw new AppError('Cloudinary media storage is not configured on the API server.', {
          statusCode: 503,
          code: 'MEDIA_STORAGE_UNAVAILABLE',
        });
      }
      const sig = getMediaUploadSignature({
        folder: 'social-hub/campaigns',
        publicId: `camp-${req.tenantId}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        resourceType: cfg.resourceType,
      });
      return sendSuccess(res, {
        statusCode: 200,
        message: 'Upload signature generated.',
        data: { ...sig, mediaType },
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/media',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CAMPAIGNS),
  requirePermission(PERMISSIONS.CAMPAIGNS_ADD),
  uploadMedia.single('media'),
  validate({ body: emptyPassthroughSchema }),
  async (req, res, next) => {
    try {
      if (!req.file) {
        throw new AppError('Please attach an image, video, or audio file.', {
          statusCode: 400,
          code: 'FILE_REQUIRED',
          field: 'media',
        });
      }
      const mime = String(req.file.mimetype || '').toLowerCase();
      let mediaType = null;
      for (const [type, cfg] of Object.entries(MEDIA_MIMES)) {
        if (cfg.mimes.has(mime)) {
          mediaType = type;
          break;
        }
      }
      if (!mediaType) {
        throw new AppError('Unsupported media type. Allowed: JPEG/PNG/WebP images, MP4/WebM/MOV video, MP3/M4A/OGG/WAV audio.', {
          statusCode: 400,
          code: 'VALIDATION_ERROR',
          field: 'media',
        });
      }
      const cfg = MEDIA_MIMES[mediaType];
      if (req.file.size > cfg.maxBytes) {
        throw new AppError(`File too large. Max allowed size for ${mediaType} is ${Math.round(cfg.maxBytes / (1024 * 1024))} MB.`, {
          statusCode: 400,
          code: 'VALIDATION_ERROR',
          field: 'media',
        });
      }
      if (!isCloudinaryEnabled()) {
        throw new AppError('Cloudinary media storage is not configured on the API server.', {
          statusCode: 503,
          code: 'MEDIA_STORAGE_UNAVAILABLE',
        });
      }
      const uploaded = await uploadMediaBuffer({
        buffer: req.file.buffer,
        folder: 'social-hub/campaigns',
        publicId: `camp-${req.tenantId}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        resourceType: cfg.resourceType,
      });
      if ((mediaType === 'video' || mediaType === 'audio') && uploaded.duration !== null && Number(uploaded.duration) > 30.5) {
        await deleteMediaAsset(uploaded.publicId, cfg.resourceType);
        throw new AppError('Audio and video must be 30 seconds or shorter.', {
          statusCode: 400,
          code: 'VALIDATION_ERROR',
          field: 'media',
        });
      }
      return sendSuccess(res, {
        statusCode: 201,
        message: 'Media uploaded.',
        data: {
          mediaType,
          mediaUrl: uploaded.secureUrl,
          mediaMime: uploaded.format === 'webp' ? 'image/webp' : mime,
          mediaFormat: uploaded.format,
          mediaBytes: uploaded.bytes,
          mediaFilename: req.file.originalname || `media.${mediaType}`,
          mediaDurationSec: uploaded.duration !== null ? Number(uploaded.duration) : null,
        },
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.get('/:id/report', authenticate, requireTenant, requireModule(MODULE_KEYS.CAMPAIGNS), requirePermission(PERMISSIONS.CAMPAIGNS_VIEW), validate({ params: idParamSchema }), async (req, res, next) => {
  try {
    const campId = Number(req.params.id);
    const [campRes, recRes] = await Promise.all([
      query(`SELECT * FROM campaigns WHERE id = $1 AND client_id = $2`, [campId, req.tenantId]),
      query(
        `SELECT cr.*, ct.full_name, msg.error_message, msg.error_message AS failure_reason, msg.provider_message_id
         FROM campaign_recipients cr
         JOIN contacts ct ON ct.id = cr.contact_id
         LEFT JOIN LATERAL (
           SELECT m.error_message, m.provider_message_id
           FROM messages m
           WHERE m.campaign_recipient_id = cr.id
           ORDER BY m.id DESC
           LIMIT 1
         ) msg ON TRUE
         WHERE cr.campaign_id = $1 AND cr.client_id = $2 ORDER BY cr.id ASC`,
        [campId, req.tenantId]
      ),
    ]);
    if (campRes.rowCount === 0) throw new AppError('Campaign not found.', { statusCode: 404, code: 'CAMPAIGN_NOT_FOUND' });
    return sendSuccess(res, { message: 'Campaign report retrieved.', data: { campaign: campRes.rows[0], recipients: recRes.rows } });
  } catch (err) {
    return next(err);
  }
});

export default router;
