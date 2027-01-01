import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  clientLimitsSchema,
  createClientLimitsSchema,
  DEFAULT_CLIENT_LIMITS,
  idParamSchema,
  PLATFORM_MODULES,
  suggestUsernameFromEmail,
  USER_ROLES,
  usernameSchema,
} from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { requireRole } from '../../middlewares/permission.middleware.js';
import { listQuerySchema, validate } from '../../middlewares/validate.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { invalidateAuthContextClient } from '../../services/authContextCache.js';
import { ensureUsernameSchema } from '../../services/usernameSchema.service.js';
import {
  getAdminChartsCache,
  invalidateAdminChartsCache,
  invalidateClientChartsCache,
  setAdminChartsCache,
} from '../../services/chartCache.service.js';
import { AppError } from '../../utils/appError.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { parseListQuery, buildSearchClause, buildOrderBy, paginatedData, wantsPagination } from '../../utils/pagination.js';
import { validatePositiveIntParam } from '../../utils/params.js';
import { hashPassword } from '../../utils/password.js';

const router = Router();

router.use(authenticate, requireRole(USER_ROLES.SUPER_ADMIN));
router.param('id', validatePositiveIntParam('id'));

const RESERVED_SLUGS = new Set([
  'www',
  'admin',
  'api',
  'app',
  'login',
  'super-admin',
  'shop',
  'dashboard',
  'static',
  'assets',
  'mail',
]);

const createClientSchema = z.object({
  clientCode: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{2,40}$/, 'Shop slug must be 3–41 lowercase letters, numbers, or hyphens and start with a letter or number')
    .refine((v) => !RESERVED_SLUGS.has(v), 'This shop slug is reserved by the platform'),
  name: z.string().trim().min(2).max(200),
  industryType: z.string().trim().max(100).optional(),
  contactEmail: z.string().trim().email().optional().or(z.literal('')),
  contactPhone: z.string().trim().max(30).optional(),
  adminFullName: z.string().trim().min(2).max(150).optional(),
  adminEmail: z.string().trim().email().optional().or(z.literal('')),
  adminUsername: usernameSchema.optional().or(z.literal('')),
  adminPassword: z.string().min(6).optional().or(z.literal('')),
  enabledModules: z.array(z.string().trim().min(1)).optional(),
  limits: createClientLimitsSchema.optional(),
});

const updateClientSchema = z.object({
  name: z.string().trim().min(2).max(200).optional(),
  industryType: z.string().trim().max(100).nullable().optional(),
  contactEmail: z.string().trim().email().nullable().optional().or(z.literal('')),
  contactPhone: z.string().trim().max(30).nullable().optional(),
});

const statusSchema = z.object({
  status: z.enum(['active', 'suspended', 'inactive']),
});

const limitsSchema = clientLimitsSchema;

const modulesSchema = z.object({
  enabledModules: z.array(z.string().trim().min(1)),
});

const adminFieldSchema = z.object({
  fieldKey: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z][a-z0-9_]*$/, 'Field key must start with a lowercase letter and use only a-z, 0-9, _'),
  label: z.string().trim().min(1).max(150),
  fieldType: z.enum([
    'text',
    'number',
    'mobile',
    'email',
    'date',
    'dropdown',
    'textarea',
    'checkbox',
    'radio',
    'file_upload',
    'image_upload',
    'qr_code',
  ]),
  isRequired: z.boolean().default(false),
  placeholder: z.string().max(255).nullable().optional(),
  defaultValue: z.string().max(500).nullable().optional(),
  allowExcelImport: z.boolean().default(true),
  allowPdfMapping: z.boolean().default(true),
  displayOrder: z.number().int().min(0).default(0),
  options: z.array(z.string().trim().min(1)).optional(),
});

const adminUpdateFieldSchema = z.object({
  label: z.string().trim().min(1).max(150).optional(),
  isRequired: z.boolean().optional(),
  placeholder: z.string().max(255).nullable().optional(),
  defaultValue: z.string().max(500).nullable().optional(),
  isActive: z.boolean().optional(),
  allowExcelImport: z.boolean().optional(),
  allowPdfMapping: z.boolean().optional(),
  displayOrder: z.number().int().min(0).optional(),
  options: z.array(z.string().trim().min(1)).optional(),
});

async function assertClientExists(clientId) {
  if (!Number.isInteger(clientId) || clientId <= 0) {
    throw new AppError('Invalid client ID.', { statusCode: 400, code: 'INVALID_CLIENT_ID' });
  }
  const res = await query(`SELECT id FROM clients WHERE id = $1 AND deleted_at IS NULL`, [clientId]);
  if (res.rowCount === 0) {
    throw new AppError('Client not found.', { statusCode: 404, code: 'CLIENT_NOT_FOUND' });
  }
}

/**
 * @openapi
 * /admin/dashboard:
 *   get:
 *     tags: [Super Admin]
 *     summary: Platform-wide counts, client-by-client usage, and recent audit logs
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Super Admin dashboard metrics
 */
const clientsListQuerySchema = listQuerySchema(['id', 'name', 'client_code', 'status', 'created_at'], 'id');
const auditLogsQuerySchema = listQuerySchema(['created_at'], 'created_at', { limit: z.coerce.number().int().min(1).max(100).optional() });
const errorLogsQuerySchema = listQuerySchema(['created_at', 'severity', 'error_type'], 'created_at', {
  limit: z.coerce.number().int().min(1).max(100).optional(),
  errorType: z.string().trim().max(64).optional(),
  severity: z.string().trim().max(32).optional(),
});
const pruneQuerySchema = z.object({ days: z.coerce.number().int().min(1).max(3650).optional() }).passthrough();
const errorIdParamsSchema = z.object({ errorId: z.string().trim().min(1).max(64) });
const chartsQuerySchema = z.object({ days: z.coerce.number().int().optional() }).passthrough();

router.get('/dashboard', validate({ noInput: true }), async (_req, res, next) => {
  try {
    const [totalsRes, perClientRes, logsRes] = await Promise.all([
      query(`
        SELECT
          (SELECT COUNT(*)::int FROM clients WHERE deleted_at IS NULL AND status = 'active' AND is_active = TRUE) AS active_clients,
          (SELECT COUNT(*)::int FROM clients WHERE deleted_at IS NULL AND (status <> 'active' OR is_active = FALSE)) AS inactive_clients,
          (SELECT COUNT(*)::int FROM client_users WHERE deleted_at IS NULL AND is_active = TRUE) AS total_users,
          (SELECT COUNT(*)::int FROM whatsapp_accounts WHERE is_active = TRUE AND status = 'connected') AS connected_whatsapp_accounts,
          (SELECT COUNT(*)::int FROM messages WHERE status IN ('sent','delivered','read')) AS messages_sent,
          (SELECT COUNT(*)::int FROM generated_documents WHERE status = 'generated') AS pdfs_generated,
          (SELECT COUNT(*)::int FROM pdf_generation_jobs WHERE status = 'failed')
            + (SELECT COUNT(*)::int FROM import_jobs WHERE status = 'failed')
            + (SELECT COUNT(*)::int FROM campaigns WHERE status = 'failed') AS failed_jobs,
          (SELECT COALESCE(SUM(size_bytes), 0)::bigint FROM file_storage) AS storage_bytes
      `),
      query(`
        SELECT c.id, c.client_code, c.name, c.status,
               (SELECT COUNT(*)::int FROM client_users cu WHERE cu.client_id = c.id AND cu.deleted_at IS NULL) AS users,
               (SELECT COUNT(*)::int FROM whatsapp_accounts wa WHERE wa.client_id = c.id AND wa.status = 'connected') AS connected_wa,
               (SELECT COUNT(*)::int FROM messages m WHERE m.client_id = c.id AND m.status IN ('sent','delivered','read')) AS messages_sent,
               (SELECT COUNT(*)::int FROM generated_documents gd WHERE gd.client_id = c.id AND gd.status = 'generated') AS pdfs_generated,
               (SELECT COALESCE(SUM(fs.size_bytes), 0)::bigint FROM file_storage fs WHERE fs.client_id = c.id) AS storage_bytes
        FROM clients c
        WHERE c.deleted_at IS NULL
        ORDER BY c.id ASC
      `),
      query(`
        SELECT id, client_id, actor_type, actor_id, action, entity_type, entity_id, created_at
        FROM audit_logs
        ORDER BY created_at DESC LIMIT 15
      `),
    ]);

    return sendSuccess(res, {
      message: 'Super Admin dashboard metrics retrieved.',
      data: {
        totals: totalsRes.rows[0],
        clientUsage: perClientRes.rows,
        recentAuditLogs: logsRes.rows,
      },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/reports:
 *   get:
 *     tags: [Super Admin, Reports]
 *     summary: Platform-wide reports across all clients, failed jobs, and audit logs
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Platform reports }
 */
router.get('/reports', validate({ noInput: true }), async (_req, res, next) => {
  try {
    const [clientSummaryRes, failedJobsRes, auditRes, auditCountRes, deliveryLogsRes, campaignsRes] = await Promise.all([
      query(`
        SELECT c.id, c.client_code, c.name, c.status,
               (SELECT COUNT(*)::int FROM contacts ct WHERE ct.client_id = c.id AND ct.deleted_at IS NULL) AS contacts,
               (SELECT COUNT(*)::int FROM messages m WHERE m.client_id = c.id AND m.status IN ('sent','delivered','read')) AS messages_sent,
               (SELECT COUNT(*)::int FROM messages m WHERE m.client_id = c.id AND m.status = 'failed') AS messages_failed,
               (SELECT COUNT(*)::int FROM generated_documents gd WHERE gd.client_id = c.id AND gd.status = 'generated') AS pdfs_generated,
               (SELECT COUNT(*)::int FROM document_delivery dd WHERE dd.client_id = c.id AND dd.status = 'sent') AS pdfs_delivered,
               (SELECT COALESCE(SUM(fs.size_bytes), 0)::bigint FROM file_storage fs WHERE fs.client_id = c.id) AS storage_bytes
        FROM clients c
        WHERE c.deleted_at IS NULL
        ORDER BY c.id ASC
      `),
      query(`
        SELECT * FROM (
          SELECT ('campaign-' || cp.id) AS id,
                 cp.id AS job_id,
                 'Campaign' AS job_type,
                 cp.name AS job_name,
                 cp.client_id,
                 c.name AS client_name,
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
          LEFT JOIN clients c ON c.id = cp.client_id
          WHERE cp.status = 'failed' OR cp.failed_count > 0

          UNION ALL

          SELECT ('pdf-' || pj.id) AS id,
                 pj.id AS job_id,
                 'PDF Generation' AS job_type,
                 ('Batch #' || pj.id) AS job_name,
                 pj.client_id,
                 c.name AS client_name,
                 pj.status,
                 pj.total_count,
                 pj.failed_count,
                 pj.failure_reason,
                 pj.created_at
          FROM pdf_generation_jobs pj
          LEFT JOIN clients c ON c.id = pj.client_id
          WHERE pj.status IN ('failed', 'partial') OR pj.failed_count > 0

          UNION ALL

          SELECT ('import-' || ij.id) AS id,
                 ij.id AS job_id,
                 'Contact Import' AS job_type,
                 ('Import #' || ij.id) AS job_name,
                 ij.client_id,
                 c.name AS client_name,
                 ij.status,
                 ij.total_rows AS total_count,
                 ij.invalid_rows AS failed_count,
                 NULL::text AS failure_reason,
                 ij.created_at
          FROM import_jobs ij
          LEFT JOIN clients c ON c.id = ij.client_id
          WHERE ij.status = 'failed' OR ij.invalid_rows > 0
        ) AS failed_jobs
        ORDER BY created_at DESC
        LIMIT 100
      `),
      query(`
        SELECT al.id, al.client_id, al.actor_type, al.actor_id, al.action, al.entity_type, al.entity_id, al.created_at,
               c.name AS client_name,
               COALESCE(cu.full_name, sa.full_name) AS actor_name,
               cu.user_type AS actor_role
        FROM audit_logs al
        LEFT JOIN clients c ON c.id = al.client_id
        LEFT JOIN client_users cu ON cu.id = al.actor_id AND al.actor_type = 'client_user'
        LEFT JOIN system_admins sa ON sa.id = al.actor_id AND al.actor_type = 'super_admin'
        ORDER BY al.created_at DESC
      `),
      query(`SELECT COUNT(*)::int AS total FROM audit_logs`),
      query(`
        SELECT dal.log_id, dal.client_id, c.name AS client_name, dal.delivery_type, dal.recipient_name,
               dal.recipient_mobile, dal.sender_label, dal.item_summary, dal.status, dal.error_message, dal.event_at
        FROM delivery_activity_logs dal
        LEFT JOIN clients c ON c.id = dal.client_id
        ORDER BY dal.event_at DESC LIMIT 500
      `),
      query(`
        SELECT cp.id, cp.client_id, c.name AS client_name, cp.name, cp.status, cp.total_recipients,
               cp.sent_count, cp.delivered_count, cp.read_count, cp.failed_count, cp.created_at
        FROM campaigns cp
        LEFT JOIN clients c ON c.id = cp.client_id
        ORDER BY cp.id DESC LIMIT 200
      `),
    ]);

    return sendSuccess(res, {
      message: 'Super Admin platform reports retrieved.',
      data: {
        clientSummary: clientSummaryRes.rows,
        failedPdfJobs: failedJobsRes.rows,
        auditLogs: auditRes.rows,
        auditTotal: Number(auditCountRes.rows[0]?.total ?? auditRes.rows.length),
        deliveryLogs: deliveryLogsRes.rows,
        campaigns: campaignsRes.rows,
      },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/clients/{id}/assign-admin:
 *   post:
 *     tags: [Super Admin]
 *     summary: Assign a new Client Admin user to a client workspace
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       201: { description: Client Admin assigned }
 */
router.post('/clients/:id/assign-admin', validate({ params: idParamSchema, body: z.record(z.any()) }), async (req, res, next) => {
  try {
    await ensureUsernameSchema();
    const clientId = Number(req.params.id);
    await assertClientExists(clientId);
    const body = z
      .object({
        fullName: z.string().trim().min(2).max(150),
        email: z.string().trim().email(),
        username: usernameSchema.optional(),
        password: z.string().min(6),
      })
      .parse(req.body);

    const resolvedUsername = body.username || suggestUsernameFromEmail(body.email);
    const takenRes = await query(
      `SELECT 1 FROM client_users WHERE LOWER(username) = LOWER($1) LIMIT 1`,
      [resolvedUsername]
    );
    if (takenRes.rowCount > 0) {
      throw new AppError('Username is already taken. Please choose a different username.', {
        statusCode: 409,
        code: 'USERNAME_TAKEN',
        field: 'username',
      });
    }

    const pwHash = await hashPassword(body.password);
    const dupAdmin = await query(
      `SELECT id FROM client_users WHERE client_id = $1 AND LOWER(email) = LOWER($2) AND deleted_at IS NULL LIMIT 1`,
      [clientId, body.email.trim()]
    );
    if (dupAdmin.rowCount > 0) {
      throw new AppError('A team member with this email is already registered.', {
        statusCode: 409,
        code: 'ALREADY_REGISTERED',
        field: 'email',
      });
    }
    const assigned = await withTransaction(async (tx) => {
      const userIns = await tx.query(
        `INSERT INTO client_users (client_id, full_name, email, username, password_hash, user_type, is_active)
         VALUES ($1, $2, $3, $4, $5, 'client_admin', TRUE)
         RETURNING id, client_id, full_name, email, username, user_type`,
        [clientId, body.fullName, body.email.toLowerCase(), resolvedUsername, pwHash]
      );
      const roleRes = await tx.query(
        `SELECT id FROM roles WHERE client_id = $1 AND role_key = 'client_admin' LIMIT 1`,
        [clientId]
      );
      if (roleRes.rowCount > 0) {
        await tx.query(
          `INSERT INTO user_roles (client_id, user_id, role_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
          [clientId, userIns.rows[0].id, roleRes.rows[0].id]
        );
      }
      return userIns.rows[0];
    });

    await recordAuditLog({
      clientId,
      actorType: req.auth.actorType,
      actorId: req.auth.userId,
      action: 'CLIENT_ADMIN_ASSIGNED',
      entityType: 'client_user',
      entityId: Number(assigned.id),
      metadata: { targetUserId: Number(assigned.id) },
      req,
    });
    await recordAuditLog({
      clientId,
      actorType: req.auth.actorType,
      actorId: req.auth.userId,
      action: 'PASSWORD_CHANGED',
      entityType: 'client_user',
      entityId: Number(assigned.id),
      metadata: { method: 'super_admin_assign_admin', targetUserId: Number(assigned.id) },
      req,
    });

    return sendSuccess(res, { statusCode: 201, message: 'Client Admin assigned.', data: assigned });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/clients:
 *   get:
 *     tags: [Super Admin]
 *     summary: List all clients with limits, enabled modules, and usage counts
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: List of clients
 */
router.get('/clients', validate({ query: clientsListQuerySchema }), async (req, res, next) => {
  try {
    const lp = parseListQuery(req, {
      sortMap: { id: 'c.id', name: 'c.name', status: 'c.status', created_at: 'c.created_at', contact_count: 'contact_count' },
      defaultSort: 'id',
      defaultLimit: 50,
    });
    const params = [];
    let where = 'c.deleted_at IS NULL';
    const qClause = buildSearchClause(lp.q, ['c.name', 'c.client_code', 'c.contact_email'], params);
    if (qClause) where += qClause;
    const paginated = wantsPagination(req) || !!lp.q;

    const selectCols = `c.id, c.client_code, c.name, c.industry_type, c.contact_email, c.contact_phone,
              c.status, c.is_active, c.created_at,
              cl.max_users, cl.max_devices_per_user, cl.max_whatsapp_accounts,
              cl.max_monthly_messages, cl.max_monthly_pdfs, cl.max_storage_mb,
              COALESCE(
                (SELECT json_agg(cm.module_key ORDER BY cm.module_key)
                 FROM client_modules cm WHERE cm.client_id = c.id AND cm.is_enabled = TRUE),
                '[]'::json
              ) AS enabled_modules,
              (SELECT COUNT(*)::int FROM client_users cu WHERE cu.client_id = c.id AND cu.deleted_at IS NULL) AS user_count,
              (SELECT cu.username FROM client_users cu WHERE cu.client_id = c.id AND cu.user_type = 'client_admin' AND cu.deleted_at IS NULL ORDER BY cu.id ASC LIMIT 1) AS admin_username,
              (SELECT COUNT(*)::int FROM contacts ct WHERE ct.client_id = c.id AND ct.deleted_at IS NULL) AS contact_count,
              (SELECT COUNT(*)::int FROM pdf_templates pt WHERE pt.client_id = c.id AND pt.deleted_at IS NULL) AS pdf_template_count,
              (SELECT COUNT(*)::int FROM generated_documents gd WHERE gd.client_id = c.id AND gd.status = 'generated') AS generated_pdf_count`;
    const fromJoin = `FROM clients c LEFT JOIN client_limits cl ON cl.client_id = c.id`;

    if (paginated) {
      const countRes = await query(`SELECT COUNT(*)::int AS total ${fromJoin} WHERE ${where}`, params);
      const rowsRes = await query(
        `SELECT ${selectCols} ${fromJoin} WHERE ${where}${buildOrderBy(lp.sortExpr, lp.sortOrder, 'c.id ASC', 'c.id')} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, lp.limit, lp.offset]
      );
      return sendSuccess(res, {
        message: 'Platform clients retrieved.',
        data: paginatedData(rowsRes.rows, countRes.rows[0]?.total, lp),
      });
    }

    const clientsRes = await query(
      `SELECT ${selectCols} ${fromJoin} WHERE ${where} ORDER BY c.id ASC`,
      params
    );

    return sendSuccess(res, {
      message: 'Platform clients retrieved.',
      data: clientsRes.rows,
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/clients:
 *   post:
 *     tags: [Super Admin]
 *     summary: Create a new client workspace, limits, default modules, roles, and optional Client Admin user
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201:
 *         description: Client created
 */
router.post('/clients', validate({ body: z.object({ name: z.string().trim().min(1).max(150) }).passthrough() }), async (req, res, next) => {
  try {
    const rawBody = {
      ...(req.body || {}),
      clientCode: req.body?.clientCode || req.body?.slug,
      adminFullName: req.body?.adminFullName || req.body?.adminName,
    };
    const payload = createClientSchema.parse(rawBody);
    const [dupSlug, dupName, dupEmail] = await Promise.all([
      query(`SELECT id FROM clients WHERE LOWER(client_code) = LOWER($1) AND deleted_at IS NULL LIMIT 1`, [payload.clientCode.trim()]),
      query(`SELECT id FROM clients WHERE LOWER(name) = LOWER($1) AND deleted_at IS NULL LIMIT 1`, [payload.name.trim()]),
      payload.adminEmail
        ? query(`SELECT id FROM client_users WHERE LOWER(email) = LOWER($1) AND deleted_at IS NULL LIMIT 1`, [payload.adminEmail.trim()])
        : Promise.resolve({ rowCount: 0 }),
    ]);
    if (dupSlug.rowCount > 0) {
      throw new AppError('A shop with this URL slug is already registered.', {
        statusCode: 409,
        code: 'ALREADY_REGISTERED',
        field: 'slug',
      });
    }
    if (dupName.rowCount > 0) {
      throw new AppError('A shop with this name is already registered.', {
        statusCode: 409,
        code: 'ALREADY_REGISTERED',
        field: 'name',
      });
    }
    if (dupEmail.rowCount > 0) {
      throw new AppError('A client with this email is already registered.', {
        statusCode: 409,
        code: 'ALREADY_REGISTERED',
        field: 'adminEmail',
      });
    }
    const enabledSet = Array.isArray(payload.enabledModules) && payload.enabledModules.length > 0
      ? new Set(payload.enabledModules)
      : null;

    let initialAdmin = null;
    const created = await withTransaction(async (tx) => {
      const clientInsert = await tx.query(
        `INSERT INTO clients (client_code, name, industry_type, contact_email, contact_phone, status, is_active, created_by)
         VALUES ($1, $2, $3, $4, $5, 'active', TRUE, $6)
         RETURNING id, client_code, name, industry_type, status, is_active, created_at`,
        [
          payload.clientCode,
          payload.name,
          payload.industryType || null,
          payload.contactEmail || null,
          payload.contactPhone || null,
          req.auth.userId,
        ]
      );
      const client = clientInsert.rows[0];
      const lim = payload.limits || DEFAULT_CLIENT_LIMITS;

      const limitRes = await tx.query(
        `INSERT INTO client_limits (client_id, max_users, max_devices_per_user, max_whatsapp_accounts, max_monthly_messages, max_monthly_pdfs, max_storage_mb, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING max_users, max_devices_per_user, max_whatsapp_accounts, max_monthly_messages, max_monthly_pdfs, max_storage_mb`,
        [
          client.id,
          lim.maxUsers ?? DEFAULT_CLIENT_LIMITS.maxUsers,
          lim.maxDevicesPerUser ?? DEFAULT_CLIENT_LIMITS.maxDevicesPerUser,
          lim.maxWhatsappAccounts ?? DEFAULT_CLIENT_LIMITS.maxWhatsappAccounts,
          lim.maxMonthlyMessages ?? DEFAULT_CLIENT_LIMITS.maxMonthlyMessages,
          lim.maxMonthlyPdfs ?? DEFAULT_CLIENT_LIMITS.maxMonthlyPdfs,
          lim.maxStorageMb ?? DEFAULT_CLIENT_LIMITS.maxStorageMb,
          req.auth.userId,
        ]
      );
      client.limits = limitRes.rows[0];

      for (const mod of PLATFORM_MODULES) {
        const isEnabled = enabledSet ? enabledSet.has(mod.key) : true;
        await tx.query(
          `INSERT INTO client_modules (client_id, module_key, is_enabled, assigned_by)
           VALUES ($1, $2, $3, $4)`,
          [client.id, mod.key, isEnabled, req.auth.userId]
        );
      }

      const roleRes = await tx.query(
        `INSERT INTO roles (client_id, role_key, name, description, is_system_role)
         VALUES ($1, 'client_admin', 'Client Admin', 'Full access within client workspace', TRUE)
         RETURNING id`,
        [client.id]
      );
      await tx.query(
        `INSERT INTO role_permissions (role_id, permission_id)
         SELECT $1, id FROM permissions`,
        [roleRes.rows[0].id]
      );

      const staffRoleRes = await tx.query(
        `INSERT INTO roles (client_id, role_key, name, description, is_system_role)
         VALUES ($1, 'campaign_operator', 'Campaign & Template Staff', 'Manages contacts, PDF templates, generation, and WhatsApp delivery', TRUE)
         RETURNING id`,
        [client.id]
      );
      await tx.query(
        `INSERT INTO role_permissions (role_id, permission_id)
         SELECT $1, id FROM permissions
         WHERE code = ANY($2::text[])`,
        [
          staffRoleRes.rows[0].id,
          [
            'dashboard:view',
            'contacts:view',
            'contacts:add',
            'contacts:edit',
            'contacts:import',
            'whatsapp:view',
            'whatsapp:add',
            'whatsapp:edit',
            'pdf_templates:view',
            'pdf_templates:edit',
            'pdf_generation:view',
            'pdf_generation:add',
            'pdf_generation:export',
            'pdf_delivery:view',
            'pdf_delivery:send',
            'reports:view',
          ],
        ]
      );

      if (payload.adminEmail) {
        await ensureUsernameSchema();
        const adminUsername = payload.adminUsername || suggestUsernameFromEmail(payload.adminEmail);
        const takenRes = await tx.query(
          `SELECT 1 FROM client_users WHERE LOWER(username) = LOWER($1) LIMIT 1`,
          [adminUsername]
        );
        if (takenRes.rowCount > 0) {
          throw new AppError('Username is already taken. Please choose a different username.', {
            statusCode: 409,
            code: 'USERNAME_TAKEN',
            field: 'adminUsername',
          });
        }
        const tempPassword =
          payload.adminPassword ||
          `${crypto.randomBytes(6).toString('base64url')}A1!`;
        const pwHash = await hashPassword(tempPassword);
        const adminName = payload.adminFullName || `${payload.name} Admin`;
        const userRes = await tx.query(
          `INSERT INTO client_users (client_id, full_name, email, username, password_hash, user_type, is_active)
           VALUES ($1, $2, $3, $4, $5, 'client_admin', TRUE)
           RETURNING id`,
          [client.id, adminName, payload.adminEmail.toLowerCase(), adminUsername, pwHash]
        );
        await tx.query(
          `INSERT INTO user_roles (client_id, user_id, role_id) VALUES ($1, $2, $3)`,
          [client.id, userRes.rows[0].id, roleRes.rows[0].id]
        );
        initialAdmin = {
          id: Number(userRes.rows[0].id),
          name: adminName,
          email: payload.adminEmail.toLowerCase(),
          username: adminUsername,
          temporaryPassword: tempPassword,
        };
      }

      return client;
    });

    if (initialAdmin?.id) {
      await recordAuditLog({
        clientId: Number(created.id),
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'PASSWORD_CHANGED',
        entityType: 'client_user',
        entityId: initialAdmin.id,
        metadata: { method: 'super_admin_create_client', targetUserId: initialAdmin.id },
        req,
      });
    }

    const baseDomain = String(process.env.APP_BASE_DOMAIN || '').trim();
    const reqOrigin = String(req.get('origin') || '').trim().replace(/\/+$/, '');
    const primaryCorsOrigin = String(process.env.CORS_ORIGIN || '').split(',')[0].trim().replace(/\/+$/, '');
    const fallbackOrigin = /^https?:\/\//i.test(reqOrigin)
      ? reqOrigin
      : /^https?:\/\//i.test(primaryCorsOrigin)
        ? primaryCorsOrigin
        : 'http://localhost:3000';
    const localMatch = fallbackOrigin.match(/^(https?):\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i);
    const isLocalOrigin = Boolean(localMatch);
    const hasWildcardSubdomain = Boolean(!isLocalOrigin && baseDomain && !baseDomain.endsWith('.vercel.app'));
    const directShopUrl = `${fallbackOrigin}/shop/${created.client_code}`;
    const shopUrls = isLocalOrigin
      ? {
          subdomainUrl: `${localMatch[1]}://${created.client_code}.localhost${localMatch[3] || ''}/login`,
          pathUrl: directShopUrl,
        }
      : hasWildcardSubdomain
        ? {
            subdomainUrl: `https://${created.client_code}.${baseDomain}/login`,
            pathUrl: `https://${baseDomain}/shop/${created.client_code}`,
          }
        : {
            subdomainUrl: directShopUrl,
            pathUrl: directShopUrl,
          };

    await recordAuditLog({
      clientId: Number(created.id),
      actorType: req.auth.actorType,
      actorId: req.auth.userId,
      action: 'CLIENT_CREATED',
      entityType: 'client',
      entityId: Number(created.id),
      metadata: {
        clientCode: created.client_code,
        hasInitialAdmin: Boolean(initialAdmin),
        enabledModulesCount: enabledSet ? enabledSet.size : PLATFORM_MODULES.length,
        limits: created.limits,
      },
      req,
    });
    invalidateAdminChartsCache();

    return sendSuccess(res, {
      statusCode: 201,
      message: 'Client workspace provisioned.',
      data: {
        ...created,
        shopUrls,
        ...(initialAdmin ? { initialAdmin } : {}),
      },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/clients/{id}:
 *   put:
 *     tags: [Super Admin]
 *     summary: Update client workspace details
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Client updated }
 */
router.put('/clients/:id', validate({ params: idParamSchema, body: updateClientSchema }), async (req, res, next) => {
  try {
    const clientId = Number(req.params.id);
    const payload = updateClientSchema.parse(req.body);
    if (payload.name) {
      const dupName = await query(
        `SELECT id FROM clients WHERE LOWER(name) = LOWER($1) AND id <> $2 AND deleted_at IS NULL LIMIT 1`,
        [payload.name.trim(), clientId]
      );
      if (dupName.rowCount > 0) {
        throw new AppError('A shop with this name is already registered.', {
          statusCode: 409,
          code: 'ALREADY_REGISTERED',
          field: 'name',
        });
      }
    }
    const updated = await query(
      `UPDATE clients
       SET name = COALESCE($1, name),
           industry_type = CASE WHEN $2 = '' THEN NULL ELSE COALESCE($2, industry_type) END,
           contact_email = CASE WHEN $3 = '' THEN NULL ELSE COALESCE($3, contact_email) END,
           contact_phone = CASE WHEN $4 = '' THEN NULL ELSE COALESCE($4, contact_phone) END,
           updated_at = NOW()
       WHERE id = $5 AND deleted_at IS NULL
       RETURNING id, client_code, name, industry_type, contact_email, contact_phone, status, is_active`,
      [payload.name ?? null, payload.industryType ?? null, payload.contactEmail ?? null, payload.contactPhone ?? null, clientId]
    );
    if (updated.rowCount === 0) {
      throw new AppError('Client not found.', { statusCode: 404, code: 'CLIENT_NOT_FOUND' });
    }
    invalidateAdminChartsCache();
    return sendSuccess(res, { message: 'Client updated.', data: updated.rows[0] });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/clients/{id}/status:
 *   patch:
 *     tags: [Super Admin]
 *     summary: Activate, suspend, or deactivate a client workspace
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Client status updated }
 */
router.patch('/clients/:id/status', validate({ params: idParamSchema, body: statusSchema }), async (req, res, next) => {
  try {
    const clientId = Number(req.params.id);
    const { status } = statusSchema.parse(req.body);
    const isActive = status === 'active';
    const updated = await query(
      `UPDATE clients SET status = $1, is_active = $2, updated_at = NOW()
       WHERE id = $3 AND deleted_at IS NULL
       RETURNING id, client_code, name, status, is_active`,
      [status, isActive, clientId]
    );
    if (updated.rowCount === 0) {
      throw new AppError('Client not found.', { statusCode: 404, code: 'CLIENT_NOT_FOUND' });
    }
    await recordAuditLog({
      clientId,
      actorType: req.auth.actorType,
      actorId: req.auth.userId,
      action: 'CLIENT_STATUS_CHANGED',
      entityType: 'client',
      entityId: clientId,
      metadata: { status, isActive },
      req,
    });
    invalidateClientChartsCache(clientId);
    return sendSuccess(res, { message: `Client status updated to ${status}.`, data: updated.rows[0] });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/clients/{id}/limits:
 *   put:
 *     tags: [Super Admin]
 *     summary: Update client resource quotas and limits
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Client limits updated }
 */
router.put('/clients/:id/limits', validate({ params: idParamSchema, body: limitsSchema }), async (req, res, next) => {
  try {
    const clientId = Number(req.params.id);
    await assertClientExists(clientId);
    const payload = limitsSchema.parse(req.body);
    const updated = await query(
      `INSERT INTO client_limits (client_id, max_users, max_devices_per_user, max_whatsapp_accounts, max_monthly_messages, max_monthly_pdfs, max_storage_mb, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (client_id) DO UPDATE SET
         max_users = EXCLUDED.max_users,
         max_devices_per_user = EXCLUDED.max_devices_per_user,
         max_whatsapp_accounts = EXCLUDED.max_whatsapp_accounts,
         max_monthly_messages = EXCLUDED.max_monthly_messages,
         max_monthly_pdfs = EXCLUDED.max_monthly_pdfs,
         max_storage_mb = EXCLUDED.max_storage_mb,
         updated_by = EXCLUDED.updated_by,
         updated_at = NOW()
       RETURNING *`,
      [
        clientId,
        payload.maxUsers,
        payload.maxDevicesPerUser,
        payload.maxWhatsappAccounts,
        payload.maxMonthlyMessages,
        payload.maxMonthlyPdfs,
        payload.maxStorageMb,
        req.auth.userId,
      ]
    );
    invalidateClientChartsCache(clientId);
    return sendSuccess(res, { message: 'Client limits updated.', data: updated.rows[0] });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/clients/{id}/modules:
 *   put:
 *     tags: [Super Admin]
 *     summary: Enable or disable platform modules for a client
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Client modules updated }
 */
router.put('/clients/:id/modules', validate({ params: idParamSchema, body: modulesSchema }), async (req, res, next) => {
  try {
    const clientId = Number(req.params.id);
    await assertClientExists(clientId);
    const { enabledModules } = modulesSchema.parse(req.body);
    const enabledSet = new Set(enabledModules);

    await withTransaction(async (tx) => {
      for (const mod of PLATFORM_MODULES) {
        await tx.query(
          `INSERT INTO client_modules (client_id, module_key, is_enabled, assigned_by)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (client_id, module_key) DO UPDATE SET
             is_enabled = EXCLUDED.is_enabled,
             assigned_by = EXCLUDED.assigned_by,
             updated_at = NOW()`,
          [clientId, mod.key, enabledSet.has(mod.key), req.auth.userId]
        );
      }
    });

    invalidateAuthContextClient(clientId);
    invalidateClientChartsCache(clientId);
    return sendSuccess(res, { message: 'Client modules updated.', data: { clientId, enabledModules } });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/clients/{id}/usage:
 *   get:
 *     tags: [Super Admin]
 *     summary: Get client usage metrics
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Client usage metrics }
 */
router.get('/clients/:id/usage', validate({ params: idParamSchema }), async (req, res, next) => {
  try {
    const clientId = Number(req.params.id);
    await assertClientExists(clientId);
    const usageRes = await query(
      `SELECT
         (SELECT COUNT(*)::int FROM client_users WHERE client_id = $1 AND deleted_at IS NULL) AS users,
         (SELECT COUNT(*)::int FROM contacts WHERE client_id = $1 AND deleted_at IS NULL) AS contacts,
         (SELECT COUNT(*)::int FROM pdf_templates WHERE client_id = $1 AND deleted_at IS NULL) AS pdf_templates,
         (SELECT COUNT(*)::int FROM generated_documents WHERE client_id = $1 AND status = 'generated') AS generated_pdfs,
         (SELECT COALESCE(SUM(size_bytes), 0)::bigint FROM file_storage WHERE client_id = $1) AS storage_bytes`,
      [clientId]
    );
    return sendSuccess(res, { message: 'Client usage metrics.', data: usageRes.rows[0] });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/clients/{id}/fields:
 *   get:
 *     tags: [Super Admin, Dynamic Fields]
 *     summary: List dynamic fields for a specific client
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Client dynamic fields
 */
router.get('/clients/:id/fields', validate({ params: idParamSchema }), async (req, res, next) => {
  try {
    const clientId = Number(req.params.id);
    await assertClientExists(clientId);
    const fieldsRes = await query(
      `SELECT cf.*,
              COALESCE(
                (SELECT json_agg(json_build_object('id', cfo.id, 'label', cfo.option_label, 'value', cfo.option_value) ORDER BY cfo.display_order)
                 FROM custom_field_options cfo WHERE cfo.custom_field_id = cf.id AND cfo.is_active = TRUE),
                '[]'::json
              ) AS options
       FROM custom_fields cf
       WHERE cf.client_id = $1
       ORDER BY cf.display_order ASC, cf.id ASC`,
      [clientId]
    );
    return sendSuccess(res, { message: 'Client dynamic fields retrieved.', data: fieldsRes.rows });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/clients/{id}/fields:
 *   post:
 *     tags: [Super Admin, Dynamic Fields]
 *     summary: Super Admin creates a dynamic field for a specific client
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       201:
 *         description: Dynamic field created
 */
router.post('/clients/:id/fields', validate({ params: idParamSchema, body: adminFieldSchema }), async (req, res, next) => {
  try {
    const clientId = Number(req.params.id);
    await assertClientExists(clientId);
    const payload = adminFieldSchema.parse(req.body);

    const created = await withTransaction(async (tx) => {
      const ins = await tx.query(
        `INSERT INTO custom_fields (
           client_id, field_key, label, field_type, is_required, placeholder,
           default_value, allow_excel_import, allow_pdf_mapping, display_order, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING *`,
        [
          clientId,
          payload.fieldKey,
          payload.label,
          payload.fieldType,
          payload.isRequired,
          payload.placeholder || null,
          payload.defaultValue || null,
          payload.allowExcelImport,
          payload.allowPdfMapping,
          payload.displayOrder,
          req.auth.userId,
        ]
      );
      const field = ins.rows[0];
      if (Array.isArray(payload.options) && payload.options.length > 0) {
        for (let i = 0; i < payload.options.length; i += 1) {
          await tx.query(
            `INSERT INTO custom_field_options (client_id, custom_field_id, option_label, option_value, display_order)
             VALUES ($1, $2, $3, $4, $5)`,
            [clientId, field.id, payload.options[i], payload.options[i], i + 1]
          );
        }
      }
      await tx.query(
        `INSERT INTO custom_field_versions (client_id, custom_field_id, version_number, snapshot, changed_by)
         VALUES ($1, $2, 1, $3::jsonb, $4)`,
        [clientId, field.id, JSON.stringify(field), req.auth.userId]
      );
      return field;
    });

    await recordAuditLog({
      clientId,
      actorType: req.auth.actorType,
      actorId: req.auth.userId,
      action: 'DYNAMIC_FIELD_CREATED',
      entityType: 'custom_field',
      entityId: Number(created.id),
      metadata: { fieldKey: created.field_key },
      req,
    });

    return sendSuccess(res, { statusCode: 201, message: 'Dynamic field created for client.', data: created });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/fields/{id}:
 *   put:
 *     tags: [Super Admin, Dynamic Fields]
 *     summary: Super Admin updates a dynamic field without changing its field_key
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Dynamic field updated
 */
router.put('/fields/:id', validate({ params: idParamSchema, body: adminUpdateFieldSchema }), async (req, res, next) => {
  try {
    const fieldId = Number(req.params.id);
    const payload = adminUpdateFieldSchema.parse(req.body);
    const updated = await withTransaction(async (tx) => {
      const up = await tx.query(
        `UPDATE custom_fields
         SET label = COALESCE($1, label),
             is_required = COALESCE($2, is_required),
             placeholder = CASE WHEN $3 = '' THEN NULL ELSE COALESCE($3, placeholder) END,
             default_value = CASE WHEN $4 = '' THEN NULL ELSE COALESCE($4, default_value) END,
             is_active = COALESCE($5, is_active),
             allow_excel_import = COALESCE($6, allow_excel_import),
             allow_pdf_mapping = COALESCE($7, allow_pdf_mapping),
             display_order = COALESCE($8, display_order),
             updated_at = NOW()
         WHERE id = $9
         RETURNING *`,
        [
          payload.label ?? null,
          payload.isRequired ?? null,
          payload.placeholder ?? null,
          payload.defaultValue ?? null,
          payload.isActive ?? null,
          payload.allowExcelImport ?? null,
          payload.allowPdfMapping ?? null,
          payload.displayOrder ?? null,
          fieldId,
        ]
      );
      if (up.rowCount === 0) {
        throw new AppError('Dynamic field not found.', { statusCode: 404, code: 'FIELD_NOT_FOUND' });
      }
      const field = up.rows[0];
      if (Array.isArray(payload.options)) {
        await tx.query(`UPDATE custom_field_options SET is_active = FALSE WHERE custom_field_id = $1`, [fieldId]);
        for (let i = 0; i < payload.options.length; i += 1) {
          await tx.query(
            `INSERT INTO custom_field_options (client_id, custom_field_id, option_label, option_value, display_order, is_active)
             VALUES ($1, $2, $3, $4, $5, TRUE)`,
            [field.client_id, field.id, payload.options[i], payload.options[i], i + 1]
          );
        }
      }
      const verRes = await tx.query(
        `SELECT COALESCE(MAX(version_number), 0)::int + 1 AS next_ver FROM custom_field_versions WHERE custom_field_id = $1`,
        [fieldId]
      );
      await tx.query(
        `INSERT INTO custom_field_versions (client_id, custom_field_id, version_number, snapshot, changed_by)
         VALUES ($1, $2, $3, $4::jsonb, $5)`,
        [field.client_id, field.id, verRes.rows[0].next_ver, JSON.stringify(field), req.auth.userId]
      );
      return field;
    });

    await recordAuditLog({
      clientId: Number(updated.client_id),
      actorType: req.auth.actorType,
      actorId: req.auth.userId,
      action: 'DYNAMIC_FIELD_UPDATED',
      entityType: 'custom_field',
      entityId: Number(updated.id),
      metadata: { fieldKey: updated.field_key },
      req,
    });

    return sendSuccess(res, { message: 'Dynamic field updated.', data: updated });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/audit-logs:
 *   get:
 *     tags: [Super Admin]
 *     summary: View recent platform security & activity audit logs
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Recent audit logs
 */
router.get('/audit-logs', validate({ query: auditLogsQuerySchema }), async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit || 25), 1), 100);
    const logsRes = await query(
      `SELECT id, client_id, actor_type, actor_id, action, entity_type, entity_id, metadata, ip_address, created_at
       FROM audit_logs
       ORDER BY created_at DESC
       LIMIT $1`,
      [limit]
    );

    return sendSuccess(res, {
      message: 'Recent audit logs retrieved.',
      data: logsRes.rows,
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/error-logs:
 *   get:
 *     tags: [Super Admin]
 *     summary: List website-wide error logs with filters and summary counts
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Error logs retrieved }
 */
router.get('/error-logs', validate({ query: errorLogsQuerySchema }), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
    const offset = (page - 1) * limit;

    const conditions = [];
    const params = [];

    if (req.query.errorType) {
      params.push(String(req.query.errorType).trim());
      conditions.push(`error_type = $${params.length}`);
    }
    if (req.query.severity) {
      params.push(String(req.query.severity).trim());
      conditions.push(`severity = $${params.length}`);
    }
    if (req.query.actorRole) {
      params.push(String(req.query.actorRole).trim());
      conditions.push(`actor_role = $${params.length}`);
    }
    if (req.query.clientId) {
      params.push(Number(req.query.clientId));
      conditions.push(`client_id = $${params.length}`);
    }
    if (req.query.dateFrom) {
      params.push(String(req.query.dateFrom));
      conditions.push(`created_at >= $${params.length}::timestamptz`);
    }
    if (req.query.dateTo) {
      params.push(String(req.query.dateTo));
      conditions.push(`created_at <= $${params.length}::timestamptz`);
    }
    const q = String(req.query.q || '').trim();
    if (q) {
      params.push(`%${q}%`);
      const idx = params.length;
      conditions.push(
        `(error_id ILIKE $${idx} OR error_name ILIKE $${idx} OR message ILIKE $${idx} OR COALESCE(source_path, '') ILIKE $${idx} OR COALESCE(actor_email, '') ILIKE $${idx} OR COALESCE(client_name, '') ILIKE $${idx})`
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const listParams = [...params, limit, offset];

    const [rowsRes, countRes, summaryRes] = await Promise.all([
      query(
        `SELECT id, error_id, error_name, error_type, severity, message, stack_trace,
                source_path, http_status, actor_role, actor_id, actor_name, actor_email,
                client_id, client_name, metadata, created_at
         FROM error_logs
         ${whereClause}
         ORDER BY created_at DESC, id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        listParams
      ),
      query(`SELECT COUNT(*)::int AS total FROM error_logs ${whereClause}`, params),
      query(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE error_type = 'frontend')::int AS frontend_count,
           COUNT(*) FILTER (WHERE error_type = 'backend')::int AS backend_count,
           COUNT(*) FILTER (WHERE error_type = 'worker')::int AS worker_count,
           COUNT(*) FILTER (WHERE error_type = 'whatsapp')::int AS whatsapp_count,
           COUNT(*) FILTER (WHERE error_type = 'database')::int AS database_count,
           COUNT(*) FILTER (WHERE severity = 'critical')::int AS critical_count,
           COUNT(*) FILTER (WHERE severity = 'error')::int AS error_count,
           COUNT(*) FILTER (WHERE severity = 'warning')::int AS warning_count
         FROM error_logs`
      ),
    ]);

    const total = Number(countRes.rows[0]?.total || 0);
    return sendSuccess(res, {
      message: 'Error logs retrieved.',
      data: rowsRes.rows,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        summary: summaryRes.rows[0] || {},
      },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/error-logs/prune:
 *   delete:
 *     tags: [Super Admin]
 *     summary: Prune error logs older than N days (default 90)
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Pruned old error logs }
 */
router.delete('/error-logs/prune', validate({ query: pruneQuerySchema, body: pruneQuerySchema }), async (req, res, next) => {
  try {
    const days = Math.min(3650, Math.max(1, Number(req.query.days ?? req.body?.days ?? 90)));
    const del = await query(
      `DELETE FROM error_logs WHERE created_at < NOW() - ($1::int * INTERVAL '1 day')`,
      [days]
    );
    await recordAuditLog({
      actorType: req.auth.actorType,
      actorId: req.auth.userId,
      action: 'ERROR_LOGS_PRUNED',
      entityType: 'error_logs',
      metadata: { days, deletedCount: del.rowCount || 0 },
      req,
    });
    invalidateAdminChartsCache();
    return sendSuccess(res, {
      message: `Pruned ${del.rowCount || 0} error logs older than ${days} days.`,
      data: { days, deletedCount: del.rowCount || 0 },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/error-logs/{errorId}:
 *   get:
 *     tags: [Super Admin]
 *     summary: Get single error log details by error_id
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Error log detail }
 */
router.get('/error-logs/:errorId', validate({ params: errorIdParamsSchema }), async (req, res, next) => {
  try {
    const errorId = String(req.params.errorId || '').trim();
    const resRow = await query(
      `SELECT id, error_id, error_name, error_type, severity, message, stack_trace,
              source_path, http_status, actor_role, actor_id, actor_name, actor_email,
              client_id, client_name, metadata, created_at
       FROM error_logs
       WHERE error_id = $1
       LIMIT 1`,
      [errorId]
    );
    if (resRow.rowCount === 0) {
      throw new AppError('Error log not found.', { statusCode: 404, code: 'ERROR_LOG_NOT_FOUND' });
    }
    return sendSuccess(res, { message: 'Error log detail retrieved.', data: resRow.rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.get('/charts', validate({ query: chartsQuerySchema }), async (req, res, next) => {
  try {
    const rawDays = Number(req.query.days);
    const days = rawDays === 7 || rawDays === 30 || rawDays === 90 ? rawDays : 30;
    const hit = getAdminChartsCache(days);
    if (hit) {
      return sendSuccess(res, { message: 'Admin chart data retrieved.', data: hit });
    }

    const [daysRes, clientsRes, topClientsRes, msgDailyRes, pdfDailyRes, errTypeRes, errSevRes, storageRes] = await Promise.all([
      query(
        `SELECT TO_CHAR(d, 'YYYY-MM-DD') AS day
         FROM generate_series(
           (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ($1::int - 1) * INTERVAL '1 day',
           (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
           INTERVAL '1 day'
         ) AS d
         ORDER BY d ASC`,
        [days]
      ),
      query(`SELECT status, COUNT(*)::int AS count FROM clients WHERE deleted_at IS NULL GROUP BY status`),
      query(
        `SELECT c.id, c.name,
                (SELECT COUNT(*)::int FROM messages m WHERE m.client_id = c.id) AS messages_sent,
                (SELECT COUNT(*)::int FROM generated_documents gd WHERE gd.client_id = c.id) AS pdfs_generated
         FROM clients c
         WHERE c.deleted_at IS NULL
         ORDER BY (
           (SELECT COUNT(*) FROM messages m WHERE m.client_id = c.id) +
           (SELECT COUNT(*) FROM generated_documents gd WHERE gd.client_id = c.id)
         ) DESC
         LIMIT 6`
      ),
      query(
        `SELECT TO_CHAR((created_at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day,
                COUNT(*) FILTER (WHERE status IN ('sent','delivered','read'))::int AS sent,
                COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
         FROM messages
         WHERE created_at >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ($1::int - 1) * INTERVAL '1 day'
         GROUP BY 1`,
        [days]
      ),
      query(
        `SELECT TO_CHAR((created_at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day,
                COUNT(*)::int AS count
         FROM generated_documents
         WHERE created_at >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ($1::int - 1) * INTERVAL '1 day'
         GROUP BY 1`,
        [days]
      ),
      query(
        `SELECT error_type, COUNT(*)::int AS count
         FROM error_logs
         WHERE created_at >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ($1::int - 1) * INTERVAL '1 day'
         GROUP BY error_type`,
        [days]
      ),
      query(
        `SELECT severity, COUNT(*)::int AS count
         FROM error_logs
         WHERE created_at >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ($1::int - 1) * INTERVAL '1 day'
         GROUP BY severity`,
        [days]
      ),
      query(`SELECT COALESCE(SUM(size_bytes), 0)::bigint AS storage_bytes FROM file_storage`),
    ]);

    const labels = daysRes.rows.map((r) => r.day);
    const msgMap = new Map(msgDailyRes.rows.map((r) => [r.day, r]));
    const pdfMap = new Map(pdfDailyRes.rows.map((r) => [r.day, r]));

    const data = {
      days,
      labels,
      clientsByStatus: clientsRes.rows,
      topClientsByUsage: topClientsRes.rows,
      platformMessagesPerDay: {
        sent: labels.map((d) => msgMap.get(d)?.sent ?? 0),
        failed: labels.map((d) => msgMap.get(d)?.failed ?? 0),
      },
      platformPdfsPerDay: labels.map((d) => pdfMap.get(d)?.count ?? 0),
      errorsByType: errTypeRes.rows,
      errorsBySeverity: errSevRes.rows,
      storageUsedBytes: Number(storageRes.rows[0]?.storage_bytes || 0),
    };

    setAdminChartsCache(days, data);
    return sendSuccess(res, { message: 'Admin chart data retrieved.', data });
  } catch (err) {
    return next(err);
  }
});

export default router;
