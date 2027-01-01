import { Router } from 'express';
import { z } from 'zod';
import { MODULE_KEYS, PERMISSIONS, positiveIdSchema } from '@social-hub/shared';
import { query } from '../../config/db.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { requireModule, requirePermission } from '../../middlewares/permission.middleware.js';
import { requireTenant } from '../../middlewares/tenant.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { AppError } from '../../utils/appError.js';
import { assertStaffWhatsappAccountAccess as assertStaffWhatsappAccess } from '../whatsapp/senderScope.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { enqueueJob, QUEUE_NAMES, removeDelayedJob } from '../../queues/queueFactory.js';
import { idempotency } from '../../middlewares/idempotency.middleware.js';
import { assertSendVerified } from '../../middlewares/sendVerify.middleware.js';
import { parseFutureScheduledAt as parseScheduledAt } from '../../utils/schedule.js';
import { runDueScheduledCatchup } from '../../services/scheduledCatchup.service.js';
import { processPdfDelivery, processPdfDeliveryRetry, validatePdfDeliveryBeforeEnqueue } from './pdfDeliver.processor.js';

const router = Router();

// Client staff may only deliver via WhatsApp accounts explicitly assigned to them.
async function assertStaffWhatsappAccountAccess(req, whatsappAccountId) {
  return assertStaffWhatsappAccess({
    tenantId: req.tenantId,
    userId: req.auth?.userId,
    role: req.auth?.role,
    whatsappAccountId,
  });
}

const sendPdfDeliverySchema = z.object({
  jobId: z.number().int().positive(),
  whatsappAccountId: z.number().int().positive(),
  documentIds: z.array(z.number().int().positive()).optional(),
  maxCount: z.number().int().positive().max(5000).optional(),
  scheduledAt: z.string().trim().nullable().optional(),
});

/**
 * @openapi
 * /pdf/delivery/send:
 *   post:
 *     tags: [PDF]
 *     summary: Send generated PDFs to ID-locked contacts via WhatsApp
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: PDF delivery completed }
 * /pdf/delivery/{jobId}/preview:
 *   get:
 *     tags: [PDF]
 *     summary: Preview ID-locked recipient eligibility before sending PDFs
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: jobId
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Recipient preview }
 * /pdf/delivery/{jobId}/retry:
 *   post:
 *     tags: [PDF]
 *     summary: Retry failed PDF deliveries for a generation job
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: jobId
 *         required: true
 *         schema: { type: integer }
 *       - in: header
 *         name: x-send-verify-token
 *         required: false
 *         schema: { type: string }
 *     responses:
 *       200: { description: Retried failed deliveries }
 * /pdf/delivery/{jobId}/schedule:
 *   patch:
 *     tags: [PDF]
 *     summary: Reschedule PDF delivery for a generation job
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: jobId
 *         required: true
 *         schema: { type: integer }
 *       - in: header
 *         name: x-send-verify-token
 *         required: false
 *         schema: { type: string }
 *     responses:
 *       200: { description: PDF delivery rescheduled }
 * /pdf/delivery/{jobId}/report:
 *   get:
 *     tags: [PDF]
 *     summary: Get PDF delivery report for a generation job
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: jobId
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Delivery report }
 */
/**
 * @openapi
 * /pdf/delivery/send:
 *   post:
 *     tags: [PDF]
 *     summary: Enqueue personalized PDF delivery over WhatsApp in background queue
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: header
 *         name: x-send-verify-token
 *         required: false
 *         schema: { type: string }
 *     responses:
 *       202:
 *         description: PDF delivery job queued
 */
const deliveryJobIdParamsSchema = z.object({ jobId: positiveIdSchema });
const deliveryScheduleBodySchema = z.object({ scheduledAt: z.string().nullable().optional() }).passthrough();

router.post(
  '/process-scheduled',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_DELIVERY),
  requirePermission(PERMISSIONS.PDF_DELIVERY_VIEW),
  validate({ noInput: true }),
  async (req, res, next) => {
    try {
      const result = await runDueScheduledCatchup({ force: true });
      return sendSuccess(res, {
        message: 'Scheduled PDF catchup checked.',
        data: result,
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/send',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_DELIVERY),
  requirePermission(PERMISSIONS.PDF_DELIVERY_SEND),
  idempotency({ ttl: 86400 }),
  validate({ body: sendPdfDeliverySchema }),
  async (req, res, next) => {
    try {
      const payload = sendPdfDeliverySchema.parse(req.body);
      const scheduledDate = parseScheduledAt(payload.scheduledAt);
      await assertStaffWhatsappAccountAccess(req, payload.whatsappAccountId);
      const { totalCount, optedOutCount, eligibleCount } = await validatePdfDeliveryBeforeEnqueue({
        tenantId: req.tenantId,
        jobId: payload.jobId,
        whatsappAccountId: payload.whatsappAccountId,
        actorRole: req.auth?.role,
        documentIds: payload.documentIds || null,
      });

      await assertSendVerified(req, 'pdf_delivery_send', {
        targetId: payload.jobId,
        whatsappAccountId: payload.whatsappAccountId,
      });

      const delayMs = scheduledDate ? Math.max(0, scheduledDate.getTime() - Date.now()) : 0;
      const nextStatus = scheduledDate ? 'scheduled' : 'processing';

      const prevJobsRes = await query(
        `SELECT DISTINCT dd.bullmq_job_id
         FROM document_delivery dd
         JOIN generated_documents gd ON gd.id = dd.generated_document_id
         WHERE gd.pdf_generation_job_id = $1 AND dd.client_id = $2 AND dd.bullmq_job_id IS NOT NULL`,
        [payload.jobId, req.tenantId]
      );
      for (const row of prevJobsRes.rows) {
        await removeDelayedJob(QUEUE_NAMES.PDF_DELIVER, row.bullmq_job_id);
      }

      const jobPayload = {
        tenantId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        actorRole: req.auth?.role,
        jobId: payload.jobId,
        whatsappAccountId: payload.whatsappAccountId,
        documentIds: payload.documentIds || null,
        maxCount: payload.maxCount || null,
      };

      const queueInfo = await enqueueJob({
        queueName: QUEUE_NAMES.PDF_DELIVER,
        jobName: scheduledDate ? `pdf-deliver-sched-${payload.jobId}` : `pdf-deliver-${payload.jobId}`,
        payload: jobPayload,
        fallbackRunner: processPdfDelivery,
        jobOpts: scheduledDate ? { delay: delayMs, jobId: `pdf-sched-${payload.jobId}-${Date.now()}` } : {},
      });

      if (scheduledDate) {
        const selectedIds = Array.isArray(payload.documentIds) && payload.documentIds.length > 0
          ? payload.documentIds.map(Number)
          : null;
        await query(
          `INSERT INTO document_delivery (
             client_id, generated_document_id, contact_id, whatsapp_account_id,
             recipient_mobile, status, scheduled_at, bullmq_job_id, attempts
           )
           SELECT
             gd.client_id,
             gd.id,
             gd.contact_id,
             $3::bigint,
             COALESCE(
               NULLIF(regexp_replace(COALESCE(ct.mobile_number, gd.rendered_values->>'_recipient_mobile', gd.rendered_values->>'mobile_number', gd.rendered_values->>'phone', ''), '\\D', '', 'g'), ''),
               'unknown'
             ),
             'scheduled',
             $4::timestamptz,
             $5::varchar,
             0
           FROM generated_documents gd
           LEFT JOIN contacts ct ON ct.id = gd.contact_id AND ct.client_id = gd.client_id
           WHERE gd.pdf_generation_job_id = $1
             AND gd.client_id = $2
             AND gd.status = 'generated'
             AND gd.contact_id IS NOT NULL
             AND COALESCE(ct.is_opted_out, FALSE) = FALSE
             AND ($6::bigint[] IS NULL OR gd.id = ANY($6::bigint[]))
           ON CONFLICT (client_id, generated_document_id, contact_id)
           DO UPDATE SET
             status = CASE WHEN document_delivery.status = 'sent' THEN 'sent' ELSE 'scheduled' END,
             whatsapp_account_id = CASE WHEN document_delivery.status = 'sent' THEN document_delivery.whatsapp_account_id ELSE EXCLUDED.whatsapp_account_id END,
             scheduled_at = CASE WHEN document_delivery.status = 'sent' THEN document_delivery.scheduled_at ELSE EXCLUDED.scheduled_at END,
             bullmq_job_id = CASE WHEN document_delivery.status = 'sent' THEN document_delivery.bullmq_job_id ELSE EXCLUDED.bullmq_job_id END,
             updated_at = NOW()`,
          [payload.jobId, req.tenantId, payload.whatsappAccountId, scheduledDate.toISOString(), queueInfo.bullJobId || null, selectedIds]
        ).catch(() => {});
      }

      const summaryMsg = scheduledDate
        ? `PDF delivery scheduled for ${scheduledDate.toISOString()} (${eligibleCount} document(s)).`
        : optedOutCount > 0
          ? `PDF delivery queued for ${eligibleCount} document(s) (${optedOutCount} opted-out contact(s) skipped).`
          : `PDF delivery queued for ${totalCount} document(s).`;

      return sendSuccess(res, {
        statusCode: 202,
        message: summaryMsg,
        data: { ...queueInfo, jobId: payload.jobId, status: nextStatus, scheduledAt: scheduledDate?.toISOString() || null, totalCount, optedOutCount, eligibleCount },
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  '/:jobId/preview',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_DELIVERY),
  requirePermission(PERMISSIONS.PDF_DELIVERY_VIEW),
  validate({ params: deliveryJobIdParamsSchema }),
  async (req, res, next) => {
    try {
      const docsRes = await query(
        `SELECT gd.id AS document_id, gd.contact_id, gd.rendered_values, fs.original_filename AS filename,
                ct.full_name AS contact_name, ct.mobile_number AS contact_mobile, ct.is_opted_out
         FROM generated_documents gd
         JOIN file_storage fs ON fs.id = gd.file_storage_id
         LEFT JOIN contacts ct ON ct.id = gd.contact_id AND ct.client_id = gd.client_id
         WHERE gd.pdf_generation_job_id = $1 AND gd.client_id = $2 AND gd.status = 'generated'
         ORDER BY gd.id ASC`,
        [Number(req.params.jobId), req.tenantId]
      );
      const preview = docsRes.rows.map((d) => {
        const rv = d.rendered_values || {};
        const rawMob =
          d.contact_mobile ||
          rv._recipient_mobile ||
          rv.mobile_number ||
          rv.mobile ||
          rv.phone ||
          rv.phone_number ||
          rv.whatsapp ||
          rv.whatsapp_number ||
          rv.contact_number ||
          '';
        const mobile = String(rawMob).replace(/\D/g, '');
        const validNumber = /^[0-9]{10,15}$/.test(mobile);
        return {
          documentId: Number(d.document_id),
          contactId: d.contact_id ? Number(d.contact_id) : null,
          contactName:
            d.contact_name ||
            rv.full_name ||
            rv.name ||
            rv.Name ||
            rv.guest_name ||
            rv.voter_name ||
            'Unlinked Recipient',
          mobile,
          validNumber,
          isOptedOut: Boolean(d.is_opted_out),
          filename: d.filename,
          eligible: validNumber && !d.is_opted_out,
        };
      });
      return sendSuccess(res, { message: 'ID-locked recipient preview retrieved.', data: preview });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/:jobId/retry',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_DELIVERY),
  requirePermission(PERMISSIONS.PDF_DELIVERY_SEND),
  validate({ params: deliveryJobIdParamsSchema }),
  async (req, res, next) => {
    try {
      const jobId = Number(req.params.jobId);
      const failedAccountsRes = await query(
        `SELECT DISTINCT dd.whatsapp_account_id
         FROM document_delivery dd
         JOIN generated_documents gd ON gd.id = dd.generated_document_id
         WHERE gd.pdf_generation_job_id = $1 AND dd.client_id = $2 AND dd.status = 'failed'`,
        [jobId, req.tenantId]
      );
      for (const row of failedAccountsRes.rows) {
        await assertStaffWhatsappAccountAccess(req, row.whatsapp_account_id);
      }

      const failedRes = await query(
        `SELECT COUNT(*)::int AS cnt
         FROM document_delivery dd
         JOIN generated_documents gd ON gd.id = dd.generated_document_id
         WHERE gd.pdf_generation_job_id = $1 AND dd.client_id = $2 AND dd.status = 'failed'`,
        [jobId, req.tenantId]
      );
      const failedCount = Number(failedRes.rows[0]?.cnt || 0);
      if (failedCount === 0) {
        return sendSuccess(res, { message: 'No failed PDF deliveries to retry.', data: { retriedSent: 0 } });
      }

      await assertSendVerified(req, 'pdf_delivery_retry', {
        targetId: jobId,
        whatsappAccountId: failedAccountsRes.rows[0]?.whatsapp_account_id ?? null,
      });

      const queueInfo = await enqueueJob({
        queueName: QUEUE_NAMES.PDF_DELIVER,
        jobName: `pdf-deliver-retry-${jobId}`,
        payload: { tenantId: req.tenantId, actorType: req.auth.actorType, actorId: req.auth.userId, jobId },
        fallbackRunner: processPdfDeliveryRetry,
      });

      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'PDF_DELIVERY_RETRIED',
        entityType: 'pdf_generation_job',
        entityId: jobId,
        metadata: { retriedQueued: failedCount, ...queueInfo },
        req,
      });
      return sendSuccess(res, {
        statusCode: 202,
        message: `PDF delivery retry queued for ${failedCount} document(s).`,
        data: { ...queueInfo, jobId, retriedQueued: failedCount },
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  '/:jobId/report',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_DELIVERY),
  requirePermission(PERMISSIONS.PDF_DELIVERY_VIEW),
  validate({ params: deliveryJobIdParamsSchema }),
  async (req, res, next) => {
    try {
      const jobId = Number(req.params.jobId);
      const [jobRes, repRes] = await Promise.all([
        query(`SELECT id, status, failure_reason FROM pdf_generation_jobs WHERE id = $1 AND client_id = $2`, [
          jobId,
          req.tenantId,
        ]),
        query(
          `SELECT dd.*, ct.full_name AS contact_name, fs.original_filename AS filename
           FROM document_delivery dd
           JOIN generated_documents gd ON gd.id = dd.generated_document_id
           LEFT JOIN contacts ct ON ct.id = dd.contact_id
           LEFT JOIN file_storage fs ON fs.id = gd.file_storage_id
           WHERE gd.pdf_generation_job_id = $1 AND dd.client_id = $2
           ORDER BY dd.id DESC`,
          [jobId, req.tenantId]
        ),
      ]);
      const job = jobRes.rows[0] || null;
      return sendSuccess(res, {
        message: 'Delivery report retrieved.',
        data: repRes.rows,
        meta: job ? { jobStatus: job.status, failureReason: job.failure_reason || null } : null,
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/:jobId/cancel',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_DELIVERY),
  requirePermission(PERMISSIONS.PDF_DELIVERY_SEND),
  validate({ params: deliveryJobIdParamsSchema }),
  async (req, res, next) => {
    try {
      const jobId = Number(req.params.jobId);
      const curRes = await query(
        `SELECT DISTINCT dd.bullmq_job_id
         FROM document_delivery dd
         JOIN generated_documents gd ON gd.id = dd.generated_document_id
         WHERE gd.pdf_generation_job_id = $1 AND dd.client_id = $2 AND dd.bullmq_job_id IS NOT NULL`,
        [jobId, req.tenantId]
      );
      for (const row of curRes.rows) {
        await removeDelayedJob(QUEUE_NAMES.PDF_DELIVER, row.bullmq_job_id);
      }
      await query(
        `UPDATE document_delivery dd
         SET status = 'cancelled', bullmq_job_id = NULL, updated_at = NOW()
         FROM generated_documents gd
         WHERE gd.id = dd.generated_document_id AND gd.pdf_generation_job_id = $1 AND dd.client_id = $2 AND dd.status IN ('pending', 'scheduled')`,
        [jobId, req.tenantId]
      );
      return sendSuccess(res, { message: 'Scheduled PDF delivery cancelled.' });
    } catch (err) {
      return next(err);
    }
  }
);

router.patch(
  '/:jobId/schedule',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_DELIVERY),
  requirePermission(PERMISSIONS.PDF_DELIVERY_SEND),
  validate({ params: deliveryJobIdParamsSchema, body: deliveryScheduleBodySchema }),
  async (req, res, next) => {
    try {
      const jobId = Number(req.params.jobId);
      const scheduledDate = parseScheduledAt(req.body?.scheduledAt);
      if (!scheduledDate) {
        throw new AppError('Please provide a valid future scheduledAt time.', {
          statusCode: 400,
          code: 'VALIDATION_ERROR',
          field: 'scheduledAt',
        });
      }
      const whatsappAccountId = Number(req.body?.whatsappAccountId || 0);
      if (!whatsappAccountId) {
        throw new AppError('whatsappAccountId is required to reschedule PDF delivery.', {
          statusCode: 400,
          code: 'VALIDATION_ERROR',
          field: 'whatsappAccountId',
        });
      }
      await assertStaffWhatsappAccountAccess(req, whatsappAccountId);
      await assertSendVerified(req, 'pdf_delivery_reschedule', {
        targetId: jobId,
        whatsappAccountId,
      });
      const curRes = await query(
        `SELECT DISTINCT dd.bullmq_job_id
         FROM document_delivery dd
         JOIN generated_documents gd ON gd.id = dd.generated_document_id
         WHERE gd.pdf_generation_job_id = $1 AND dd.client_id = $2 AND dd.bullmq_job_id IS NOT NULL`,
        [jobId, req.tenantId]
      );
      for (const row of curRes.rows) {
        await removeDelayedJob(QUEUE_NAMES.PDF_DELIVER, row.bullmq_job_id);
      }
      const delayMs = Math.max(0, scheduledDate.getTime() - Date.now());
      const queueInfo = await enqueueJob({
        queueName: QUEUE_NAMES.PDF_DELIVER,
        jobName: `pdf-deliver-sched-${jobId}`,
        payload: {
          tenantId: req.tenantId,
          actorType: req.auth.actorType,
          actorId: req.auth.userId,
          actorRole: req.auth?.role,
          jobId,
          whatsappAccountId,
        },
        fallbackRunner: processPdfDelivery,
        jobOpts: { delay: delayMs, jobId: `pdf-sched-${jobId}-${Date.now()}` },
      });
      await query(
        `UPDATE document_delivery dd
         SET status = 'scheduled', scheduled_at = $3, bullmq_job_id = $4, updated_at = NOW()
         FROM generated_documents gd
         WHERE gd.id = dd.generated_document_id AND gd.pdf_generation_job_id = $1 AND dd.client_id = $2 AND dd.status IN ('pending', 'scheduled', 'failed')`,
        [jobId, req.tenantId, scheduledDate.toISOString(), queueInfo.bullJobId || null]
      );
      return sendSuccess(res, {
        message: 'PDF delivery rescheduled.',
        data: { jobId, status: 'scheduled', scheduledAt: scheduledDate.toISOString(), bullJobId: queueInfo.bullJobId || null },
      });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
