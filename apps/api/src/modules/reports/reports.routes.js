import { Router } from 'express';
import { z } from 'zod';
import { MODULE_KEYS, PERMISSIONS, USER_ROLES } from '@social-hub/shared';
import { query } from '../../config/db.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { requireModule, requirePermission } from '../../middlewares/permission.middleware.js';
import { requireTenant } from '../../middlewares/tenant.middleware.js';
import { listQuerySchema, validate } from '../../middlewares/validate.middleware.js';
import { getClientChartsCache, setClientChartsCache } from '../../services/chartCache.service.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { parseListQuery, buildSearchClause, buildOrderBy, paginatedData, wantsPagination } from '../../utils/pagination.js';

const router = Router();

/**
 * @openapi
 * /reports/overview:
 *   get:
 *     tags: [Reports]
 *     summary: Live PostgreSQL usage and delivery counts for the active tenant
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Usage counts and campaign metrics
 */
const deliveryLogsQuerySchema = listQuerySchema(['created_at', 'status', 'delivery_type'], 'created_at', {
  status: z.string().trim().max(32).optional(),
  type: z.string().trim().max(32).optional(),
});
const chartsQuerySchema = z.object({
  days: z.coerce.number().int().optional(),
}).passthrough();

router.get(
  '/overview',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.REPORTS),
  requirePermission(PERMISSIONS.REPORTS_VIEW),
  validate({ noInput: true }),
  async (req, res, next) => {
    try {
      const isStaff = req.auth.role === USER_ROLES.CLIENT_STAFF;
      const userId = Number(req.auth.userId);

      const summarySql = isStaff
        ? `SELECT
             (SELECT COUNT(*)::int FROM contacts WHERE client_id = $1 AND deleted_at IS NULL) AS contacts_count,
             (SELECT COUNT(*)::int FROM import_jobs WHERE client_id = $1 AND created_by = $2) AS imports_count,
             (SELECT COUNT(*)::int FROM whatsapp_accounts wa WHERE wa.client_id = $1 AND wa.is_active = TRUE AND EXISTS (SELECT 1 FROM whatsapp_account_users wau WHERE wau.whatsapp_account_id = wa.id AND wau.user_id = $2)) AS whatsapp_accounts_count,
             (SELECT COUNT(*)::int FROM messages m LEFT JOIN campaigns c ON c.id = m.campaign_id WHERE m.client_id = $1 AND (c.created_by = $2 OR (m.campaign_id IS NULL AND EXISTS (SELECT 1 FROM whatsapp_account_users wau WHERE wau.whatsapp_account_id = m.whatsapp_account_id AND wau.user_id = $2)))) AS messages_total,
             (SELECT COUNT(*)::int FROM messages m LEFT JOIN campaigns c ON c.id = m.campaign_id WHERE m.client_id = $1 AND m.status IN ('sent','delivered','read') AND (c.created_by = $2 OR (m.campaign_id IS NULL AND EXISTS (SELECT 1 FROM whatsapp_account_users wau WHERE wau.whatsapp_account_id = m.whatsapp_account_id AND wau.user_id = $2)))) AS messages_sent,
             (SELECT COUNT(*)::int FROM messages m LEFT JOIN campaigns c ON c.id = m.campaign_id WHERE m.client_id = $1 AND m.status = 'failed' AND (c.created_by = $2 OR (m.campaign_id IS NULL AND EXISTS (SELECT 1 FROM whatsapp_account_users wau WHERE wau.whatsapp_account_id = m.whatsapp_account_id AND wau.user_id = $2)))) AS messages_failed,
             (SELECT COUNT(*)::int FROM generated_documents gd JOIN pdf_generation_jobs j ON j.id = gd.pdf_generation_job_id WHERE gd.client_id = $1 AND gd.status = 'generated' AND j.created_by = $2) AS pdfs_generated,
             (SELECT COUNT(*)::int FROM generated_documents gd JOIN pdf_generation_jobs j ON j.id = gd.pdf_generation_job_id WHERE gd.client_id = $1 AND gd.status = 'failed' AND j.created_by = $2) AS pdfs_failed,
             (SELECT COUNT(*)::int FROM document_delivery dd JOIN generated_documents gd ON gd.id = dd.generated_document_id JOIN pdf_generation_jobs j ON j.id = gd.pdf_generation_job_id WHERE dd.client_id = $1 AND dd.status = 'sent' AND j.created_by = $2) AS pdfs_delivered,
             (SELECT COALESCE(SUM(size_bytes), 0)::bigint FROM file_storage WHERE client_id = $1) AS storage_bytes`
        : `SELECT
             (SELECT COUNT(*)::int FROM contacts WHERE client_id = $1 AND deleted_at IS NULL) AS contacts_count,
             (SELECT COUNT(*)::int FROM import_jobs WHERE client_id = $1) AS imports_count,
             (SELECT COUNT(*)::int FROM whatsapp_accounts WHERE client_id = $1 AND is_active = TRUE) AS whatsapp_accounts_count,
             (SELECT COUNT(*)::int FROM messages WHERE client_id = $1) AS messages_total,
             (SELECT COUNT(*)::int FROM messages WHERE client_id = $1 AND status IN ('sent','delivered','read')) AS messages_sent,
             (SELECT COUNT(*)::int FROM messages WHERE client_id = $1 AND status = 'failed') AS messages_failed,
             (SELECT COUNT(*)::int FROM generated_documents WHERE client_id = $1 AND status = 'generated') AS pdfs_generated,
             (SELECT COUNT(*)::int FROM generated_documents WHERE client_id = $1 AND status = 'failed') AS pdfs_failed,
             (SELECT COUNT(*)::int FROM document_delivery WHERE client_id = $1 AND status = 'sent') AS pdfs_delivered,
             (SELECT COALESCE(SUM(size_bytes), 0)::bigint FROM file_storage WHERE client_id = $1) AS storage_bytes`;

      const campaignsSql = isStaff
        ? `SELECT id, name, status, total_recipients, sent_count, delivered_count, read_count, failed_count, created_at
           FROM campaigns WHERE client_id = $1 AND created_by = $2 ORDER BY id DESC LIMIT 100`
        : `SELECT id, name, status, total_recipients, sent_count, delivered_count, read_count, failed_count, created_at
           FROM campaigns WHERE client_id = $1 ORDER BY id DESC LIMIT 100`;

      const auditSql = isStaff
        ? `SELECT al.id, al.client_id, al.actor_type, al.actor_id, al.action, al.entity_type, al.entity_id, al.created_at,
                  cu.full_name AS actor_name, cu.user_type AS actor_role
           FROM audit_logs al
           LEFT JOIN client_users cu ON cu.id = al.actor_id AND al.actor_type = 'client_user'
           WHERE al.client_id = $1 AND al.actor_type = 'client_user' AND al.actor_id = $2
           ORDER BY al.created_at DESC`
        : `SELECT al.id, al.client_id, al.actor_type, al.actor_id, al.action, al.entity_type, al.entity_id, al.created_at,
                  cu.full_name AS actor_name, cu.user_type AS actor_role
           FROM audit_logs al
           LEFT JOIN client_users cu ON cu.id = al.actor_id AND al.actor_type = 'client_user'
           WHERE al.client_id = $1 AND al.actor_type = 'client_user'
           ORDER BY al.created_at DESC`;

      const failedJobsSql = `
        SELECT * FROM (
          SELECT ('campaign-' || cp.id) AS id,
                 cp.id AS job_id,
                 'Campaign' AS job_type,
                 cp.name AS job_name,
                 cp.status,
                 cp.total_recipients AS total_count,
                 CASE
                   WHEN cp.failed_count > 0 THEN cp.failed_count
                   WHEN cp.status = 'failed' THEN GREATEST(cp.total_recipients - cp.sent_count, 1)
                   ELSE 0
                 END AS failed_count,
                 cp.failure_reason,
                 cp.created_at
          FROM campaigns cp
          WHERE cp.client_id = $1
            ${isStaff ? 'AND cp.created_by = $2' : ''}
            AND (cp.status = 'failed' OR cp.failed_count > 0)

          UNION ALL

          SELECT ('pdf-' || pj.id) AS id,
                 pj.id AS job_id,
                 'PDF Generation' AS job_type,
                 ('Batch #' || pj.id) AS job_name,
                 pj.status,
                 pj.total_count,
                 pj.failed_count,
                 pj.failure_reason,
                 pj.created_at
          FROM pdf_generation_jobs pj
          WHERE pj.client_id = $1
            ${isStaff ? 'AND pj.created_by = $2' : ''}
            AND (pj.status IN ('failed', 'partial') OR pj.failed_count > 0)

          UNION ALL

          SELECT ('import-' || ij.id) AS id,
                 ij.id AS job_id,
                 'Contact Import' AS job_type,
                 ('Import #' || ij.id) AS job_name,
                 ij.status,
                 ij.total_rows AS total_count,
                 ij.invalid_rows AS failed_count,
                 NULL::text AS failure_reason,
                 ij.created_at
          FROM import_jobs ij
          WHERE ij.client_id = $1
            ${isStaff ? 'AND ij.created_by = $2' : ''}
            AND (ij.status = 'failed' OR ij.invalid_rows > 0)
        ) AS failed_jobs
        ORDER BY created_at DESC
        LIMIT 100
      `;

      const scopedParams = isStaff ? [req.tenantId, userId] : [req.tenantId];

      const [summaryRes, limitsRes, campaignsRes, auditRes, failedJobsRes] = await Promise.all([
        query(summarySql, scopedParams),
        query(`SELECT * FROM client_limits WHERE client_id = $1`, [req.tenantId]),
        query(campaignsSql, scopedParams),
        query(auditSql, scopedParams),
        query(failedJobsSql, scopedParams),
      ]);

      return sendSuccess(res, {
        message: 'Reports overview retrieved.',
        data: {
          summary: summaryRes.rows[0],
          limits: limitsRes.rows[0] || null,
          campaigns: campaignsRes.rows,
          auditLogs: auditRes.rows,
          failedJobs: failedJobsRes.rows,
        },
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  '/delivery-logs',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.REPORTS),
  requirePermission(PERMISSIONS.REPORTS_VIEW),
  validate({ query: deliveryLogsQuerySchema }),
  async (req, res, next) => {
    try {
      const statusFilter = String(req.query.status || '').trim().toLowerCase();
      const typeFilter = String(req.query.type || '').trim().toLowerCase();
      const params = [req.tenantId];
      let where = 'dal.client_id = $1';

      if (req.auth.role === USER_ROLES.CLIENT_STAFF) {
        params.push(Number(req.auth.userId));
        const uidParam = `$${params.length}`;
        where += ` AND (
          (dal.delivery_type = 'pdf' AND EXISTS (
            SELECT 1 FROM document_delivery dd
            JOIN generated_documents gd ON gd.id = dd.generated_document_id
            JOIN pdf_generation_jobs j ON j.id = gd.pdf_generation_job_id
            WHERE ('pdf-' || dd.id) = dal.log_id AND j.created_by = ${uidParam}
          ))
          OR
          (dal.delivery_type = 'message' AND EXISTS (
            SELECT 1 FROM messages m
            LEFT JOIN campaigns c ON c.id = m.campaign_id
            WHERE ('msg-' || m.id) = dal.log_id
              AND (
                c.created_by = ${uidParam}
                OR (
                  m.campaign_id IS NULL
                  AND EXISTS (
                    SELECT 1 FROM whatsapp_account_users wau
                    WHERE wau.whatsapp_account_id = m.whatsapp_account_id AND wau.user_id = ${uidParam}
                  )
                )
              )
          ))
        )`;
      }

      if (statusFilter === 'sent' || statusFilter === 'failed') {
        params.push(statusFilter);
        where += ` AND dal.status = $${params.length}`;
      }
      if (typeFilter === 'pdf' || typeFilter === 'message') {
        params.push(typeFilter);
        where += ` AND dal.delivery_type = $${params.length}`;
      }
      const lp = parseListQuery(req, {
        sortMap: { event_at: 'dal.event_at', status: 'dal.status', recipient_name: 'dal.recipient_name' },
        defaultSort: 'event_at',
        defaultLimit: 50,
      });
      const paginated = wantsPagination(req) || !!lp.q;
      const qClause = buildSearchClause(lp.q, ['dal.recipient_name', 'dal.recipient_mobile', 'dal.item_summary'], params);

      const logsRes = paginated
        ? await (async () => {
            const countRes = await query(
              `SELECT COUNT(*)::int AS total FROM delivery_activity_logs dal WHERE ${where}${qClause}`,
              params
            );
            const rowsRes = await query(
              `SELECT dal.log_id, dal.delivery_type, dal.recipient_name, dal.recipient_mobile, dal.sender_label, dal.item_summary, dal.status, dal.error_message, dal.event_at
               FROM delivery_activity_logs dal
               WHERE ${where}${qClause}
               ${buildOrderBy(lp.sortExpr, lp.sortOrder, 'dal.event_at DESC', 'dal.log_id')} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
              [...params, lp.limit, lp.offset]
            );
            return { rows: rowsRes.rows, total: countRes.rows[0]?.total };
          })()
        : await (async () => {
            const r = await query(
              `SELECT dal.log_id, dal.delivery_type, dal.recipient_name, dal.recipient_mobile, dal.sender_label, dal.item_summary, dal.status, dal.error_message, dal.event_at
               FROM delivery_activity_logs dal
               WHERE ${where}
               ORDER BY dal.event_at DESC
               LIMIT 2000`,
              params
            );
            return { rows: r.rows, total: null };
          })();

function sanitizeReportError(msg) {
  if (!msg) return msg;
  const s = String(msg);
  if (
    /column\s+"[^"]+"\s+of\s+relation/i.test(s) ||
    /relation\s+"[^"]+"\s+does\s+not\s+exist/i.test(s) ||
    /syntax\s+error\s+at\s+or\s+near/i.test(s)
  ) {
    return 'Delivery failed due to a temporary server error.';
  }
  return s;
}

      const sanitizedRows = logsRes.rows.map((r) =>
        r.error_message ? { ...r, error_message: sanitizeReportError(r.error_message) } : r
      );

      return sendSuccess(res, {
        message: 'Delivery logs retrieved.',
        data: paginated ? paginatedData(sanitizedRows, logsRes.total, lp) : sanitizedRows,
      });
    } catch (err) {
      return next(err);
    }
  }
);

function parseDaysParam(raw) {
  const n = Number(raw);
  return n === 7 || n === 30 || n === 90 ? n : 30;
}

function canViewChartModule(req, mod, perm) {
  if (req.auth?.role === USER_ROLES.SUPER_ADMIN) return true;
  const mods = req.auth?.enabledModules || [];
  const perms = req.auth?.permissions || [];
  const modOk = mods.includes('*') || mods.includes(mod);
  const permOk = perms.includes('*') || perms.includes(perm);
  return modOk && permOk;
}

/**
 * @openapi
 * /reports/charts:
 *   get:
 *     tags: [Reports]
 *     summary: Time-series and breakdown chart datasets scoped by tenant and user permissions
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: days
 *         schema: { type: integer, enum: [7, 30, 90], default: 30 }
 *     responses:
 *       200:
 *         description: Chart series data
 */
router.get(
  '/charts',
  authenticate,
  requireTenant,
  requirePermission(PERMISSIONS.DASHBOARD_VIEW),
  validate({ query: chartsQuerySchema }),
  async (req, res, next) => {
    try {
      const days = parseDaysParam(req.query.days);
      const isStaff = req.auth.role === USER_ROLES.CLIENT_STAFF;
      const userId = Number(req.auth.userId);
      const tenantId = Number(req.tenantId);

      const allowCampaigns = canViewChartModule(req, MODULE_KEYS.CAMPAIGNS, PERMISSIONS.CAMPAIGNS_VIEW);
      const allowContacts = canViewChartModule(req, MODULE_KEYS.CONTACTS, PERMISSIONS.CONTACTS_VIEW);
      const allowWhatsapp = canViewChartModule(req, MODULE_KEYS.WHATSAPP, PERMISSIONS.WHATSAPP_VIEW);
      const allowPdfGen = canViewChartModule(req, MODULE_KEYS.PDF_GENERATION, PERMISSIONS.PDF_GENERATION_VIEW);
      const allowPdfDel = canViewChartModule(req, MODULE_KEYS.PDF_DELIVERY, PERMISSIONS.PDF_DELIVERY_VIEW);

      const cacheKey = `${tenantId}:${req.auth.role}:${userId}:${days}:${allowCampaigns ? 1 : 0}${allowContacts ? 1 : 0}${allowWhatsapp ? 1 : 0}${allowPdfGen ? 1 : 0}${allowPdfDel ? 1 : 0}`;
      const hit = getClientChartsCache(cacheKey);
      if (hit) {
        return sendSuccess(res, { message: 'Chart data retrieved.', data: hit });
      }

      const daysRes = await query(
        `SELECT TO_CHAR(d, 'YYYY-MM-DD') AS day
         FROM generate_series(
           (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ($1::int - 1) * INTERVAL '1 day',
           (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
           INTERVAL '1 day'
         ) AS d
         ORDER BY d ASC`,
        [days]
      );
      const labels = daysRes.rows.map((r) => r.day);
      const fillDaily = (rows, keyFn) => {
        const map = new Map(rows.map((r) => [r.day, r]));
        return labels.map((day) => keyFn(map.get(day)));
      };

      const result = { days, labels };

      if (allowCampaigns) {
        const [msgDaily, campStatus] = await Promise.all([
          query(
            isStaff
              ? `SELECT TO_CHAR((m.created_at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day,
                        COUNT(*) FILTER (WHERE m.status IN ('sent','delivered','read'))::int AS sent,
                        COUNT(*) FILTER (WHERE m.status = 'failed')::int AS failed
                 FROM messages m
                 LEFT JOIN campaigns c ON c.id = m.campaign_id
                 WHERE m.client_id = $1
                   AND m.created_at >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ($2::int - 1) * INTERVAL '1 day'
                   AND (c.created_by = $3 OR (m.campaign_id IS NULL AND EXISTS (SELECT 1 FROM whatsapp_account_users wau WHERE wau.whatsapp_account_id = m.whatsapp_account_id AND wau.user_id = $3)))
                 GROUP BY 1`
              : `SELECT TO_CHAR((created_at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day,
                        COUNT(*) FILTER (WHERE status IN ('sent','delivered','read'))::int AS sent,
                        COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
                 FROM messages
                 WHERE client_id = $1
                   AND created_at >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ($2::int - 1) * INTERVAL '1 day'
                 GROUP BY 1`,
            isStaff ? [tenantId, days, userId] : [tenantId, days]
          ),
          query(
            isStaff
              ? `SELECT status, COUNT(*)::int AS count FROM campaigns WHERE client_id = $1 AND created_by = $2 GROUP BY status`
              : `SELECT status, COUNT(*)::int AS count FROM campaigns WHERE client_id = $1 GROUP BY status`,
            isStaff ? [tenantId, userId] : [tenantId]
          ),
        ]);
        result.messagesPerDay = {
          sent: fillDaily(msgDaily.rows, (r) => r?.sent ?? 0),
          failed: fillDaily(msgDaily.rows, (r) => r?.failed ?? 0),
        };
        result.campaignsByStatus = campStatus.rows;
      }

      if (allowPdfGen || allowPdfDel) {
        const [pdfDaily, pdfDelStatus] = await Promise.all([
          allowPdfGen
            ? query(
                isStaff
                  ? `SELECT TO_CHAR((gd.created_at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day,
                            COUNT(*)::int AS count
                     FROM generated_documents gd
                     JOIN pdf_generation_jobs j ON j.id = gd.pdf_generation_job_id
                     WHERE gd.client_id = $1 AND j.created_by = $3
                       AND gd.created_at >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ($2::int - 1) * INTERVAL '1 day'
                     GROUP BY 1`
                  : `SELECT TO_CHAR((created_at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day,
                            COUNT(*)::int AS count
                     FROM generated_documents
                     WHERE client_id = $1
                       AND created_at >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ($2::int - 1) * INTERVAL '1 day'
                     GROUP BY 1`,
                isStaff ? [tenantId, days, userId] : [tenantId, days]
              )
            : Promise.resolve({ rows: [] }),
          allowPdfDel
            ? query(
                isStaff
                  ? `SELECT dd.status, COUNT(*)::int AS count
                     FROM document_delivery dd
                     JOIN generated_documents gd ON gd.id = dd.generated_document_id
                     JOIN pdf_generation_jobs j ON j.id = gd.pdf_generation_job_id
                     WHERE dd.client_id = $1 AND j.created_by = $2
                     GROUP BY dd.status`
                  : `SELECT status, COUNT(*)::int AS count FROM document_delivery WHERE client_id = $1 GROUP BY status`,
                isStaff ? [tenantId, userId] : [tenantId]
              )
            : Promise.resolve({ rows: [] }),
        ]);
        if (allowPdfGen) {
          result.pdfsPerDay = fillDaily(pdfDaily.rows, (r) => r?.count ?? 0);
        }
        if (allowPdfDel) {
          result.pdfDeliveriesByStatus = pdfDelStatus.rows;
        }
      }

      if (allowContacts) {
        const contactsDaily = await query(
          `SELECT TO_CHAR((created_at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day,
                  COUNT(*)::int AS count
           FROM contacts
           WHERE client_id = $1 AND deleted_at IS NULL
             AND created_at >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ($2::int - 1) * INTERVAL '1 day'
           GROUP BY 1`,
          [tenantId, days]
        );
        result.contactsPerDay = fillDaily(contactsDaily.rows, (r) => r?.count ?? 0);
      }

      if (allowWhatsapp) {
        const waStatus = await query(
          isStaff
            ? `SELECT wa.status, COUNT(*)::int AS count
               FROM whatsapp_accounts wa
               WHERE wa.client_id = $1 AND wa.is_active = TRUE
                 AND EXISTS (SELECT 1 FROM whatsapp_account_users wau WHERE wau.whatsapp_account_id = wa.id AND wau.user_id = $2)
               GROUP BY wa.status`
            : `SELECT status, COUNT(*)::int AS count FROM whatsapp_accounts WHERE client_id = $1 AND is_active = TRUE GROUP BY status`,
          isStaff ? [tenantId, userId] : [tenantId]
        );
        result.whatsappByStatus = waStatus.rows;
      }

      if (!isStaff) {
        const quotaRes = await query(
          `SELECT
             cl.max_users, cl.max_whatsapp_accounts, cl.max_monthly_messages, cl.max_monthly_pdfs, cl.max_storage_mb,
             (SELECT COUNT(*)::int FROM client_users WHERE client_id = $1 AND is_active = TRUE) AS users_used,
             (SELECT COUNT(*)::int FROM whatsapp_accounts WHERE client_id = $1 AND is_active = TRUE) AS wa_used,
             (SELECT COUNT(*)::int FROM messages WHERE client_id = $1 AND DATE_TRUNC('month', created_at AT TIME ZONE 'Asia/Kolkata') = DATE_TRUNC('month', NOW() AT TIME ZONE 'Asia/Kolkata')) AS messages_used,
             (SELECT COUNT(*)::int FROM generated_documents WHERE client_id = $1 AND DATE_TRUNC('month', created_at AT TIME ZONE 'Asia/Kolkata') = DATE_TRUNC('month', NOW() AT TIME ZONE 'Asia/Kolkata')) AS pdfs_used,
             (SELECT COALESCE(SUM(size_bytes), 0)::bigint FROM file_storage WHERE client_id = $1) AS storage_bytes
           FROM client_limits cl
           WHERE cl.client_id = $1
           LIMIT 1`,
          [tenantId]
        );
        if (quotaRes.rowCount > 0) {
          result.quotaUsage = quotaRes.rows[0];
        }
      }

      setClientChartsCache(cacheKey, result);

      return sendSuccess(res, { message: 'Chart data retrieved.', data: result });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
