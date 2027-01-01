import { Router } from 'express';
import { z } from 'zod';
import { idParamSchema, MODULE_KEYS, PERMISSIONS } from '@social-hub/shared';
import { query } from '../../config/db.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { requireModule, requirePermission } from '../../middlewares/permission.middleware.js';
import { requireTenant } from '../../middlewares/tenant.middleware.js';
import { listQuerySchema, validate } from '../../middlewares/validate.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { AppError } from '../../utils/appError.js';
import { assertExpectedUpdatedAt } from '../../utils/concurrency.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { parseListQuery, buildOrderBy, paginatedData, wantsPagination } from '../../utils/pagination.js';
import { createRateLimiter } from '../../middlewares/rateLimit.middleware.js';
import { translateTemplateText, SUPPORTED_TEMPLATE_LANGUAGES } from '../../services/translation.service.js';

const translateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 30,
  message: 'Too many translation requests. Please wait a minute and try again.',
});

const translateSchema = z.object({
  text: z.string().trim().min(1, 'Template message cannot be empty.').max(4000),
  sourceLang: z.enum(SUPPORTED_TEMPLATE_LANGUAGES).default('en'),
  targetLang: z.enum(SUPPORTED_TEMPLATE_LANGUAGES),
});

const router = Router();

// Super Admin without an explicit x-client-id manages platform-wide premade templates (client_id IS NULL).
function resolveTemplateScope(req, res, next) {
  if (req.auth?.role === 'super_admin') {
    const requested = req.headers?.['x-client-id'] || req.query?.clientId || req.body?.clientId;
    if (!requested) {
      req.tenantId = null;
      req.isPlatformScope = true;
      return next();
    }
  }
  return requireTenant(req, res, next);
}

const templateSchema = z.object({
  name: z.string().trim().min(2, 'Template name must be at least 2 characters.').max(150),
  body: z.string().trim().min(2, 'Template message cannot be empty.').max(4000),
  isActive: z.boolean().optional(),
  sourceTemplateId: z.number().int().positive().optional(),
  language: z.enum(SUPPORTED_TEMPLATE_LANGUAGES).optional(),
  translations: z.record(z.enum(SUPPORTED_TEMPLATE_LANGUAGES), z.string().max(4000)).optional(),
});

function normalizeTemplatePayload(raw = {}) {
  return {
    ...raw,
    body: raw.body ?? raw.messageBody ?? raw.message,
  };
}

function formatTemplateRow(row) {
  if (!row) return row;
  const text = String(row.body || '');
  const lang = row.language || 'en';
  const translations =
    row.translations && typeof row.translations === 'object' && Object.keys(row.translations).length > 0
      ? row.translations
      : { [lang]: text };
  return {
    ...row,
    body: text,
    message: text,
    language: lang,
    translations,
  };
}

function extractPlaceholders(body) {
  const matches = body.match(/\{([a-zA-Z0-9_]+)\}/g) || [];
  return Array.from(new Set(matches.map((m) => m.slice(1, -1))));
}

// Premade templates are platform-owned (client_id IS NULL, is_premade = TRUE).
// Custom templates belong to the workspace and may reference a premade source.
const TEMPLATE_SELECT = `id, name, body, placeholders, translations, is_active, is_premade, source_template_id, client_id, created_at, updated_at`;

/**
 * @openapi
 * /message-templates:
 *   get:
 *     tags: [Templates]
 *     summary: List premade platform templates plus the workspace's custom templates
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Message templates list }
 *   post:
 *     tags: [Templates]
 *     summary: Create a workspace custom message template
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Message template created }
 * /message-templates/{id}/clone:
 *   post:
 *     tags: [Templates]
 *     summary: Customize & save a premade template as a workspace copy
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Workspace copy created }
 */
const templatesListQuerySchema = listQuerySchema(['id', 'name', 'category', 'created_at'], 'id', {
  includeInactive: z.string().optional(),
  clientId: z.string().optional(),
});

router.get(
  '/',
  authenticate,
  resolveTemplateScope,
  requireModule(MODULE_KEYS.CAMPAIGNS),
  requirePermission(PERMISSIONS.CAMPAIGNS_VIEW),
  validate({ query: templatesListQuerySchema }),
  async (req, res, next) => {
    try {
      const includeInactive = req.query.includeInactive === 'true' || req.query.includeInactive === '1';
      const lp = parseListQuery(req, {
        sortMap: { id: 'id', name: 'name', category: 'category', created_at: 'created_at' },
        defaultSort: 'id',
        defaultLimit: 50,
      });
      const paginated = wantsPagination(req) || !!lp.q;
      const activeClause = includeInactive ? '' : 'AND is_active = TRUE';

      if (paginated) {
        const scopeWhere = req.isPlatformScope
          ? `deleted_at IS NULL ${activeClause} AND is_premade = TRUE AND client_id IS NULL`
          : `deleted_at IS NULL ${activeClause} AND (is_premade = TRUE OR client_id = $1)`;
        const params = req.isPlatformScope ? [] : [req.tenantId];
        let qClause = '';
        if (lp.q) {
          params.push(`%${lp.q}%`);
          qClause = ` AND (name ILIKE $${params.length} OR body ILIKE $${params.length})`;
        }
        const countRes = await query(`SELECT COUNT(*)::int AS total FROM message_templates WHERE ${scopeWhere}${qClause}`, params);
        const orderBy = buildOrderBy(lp.sortExpr, lp.sortOrder, 'id DESC');
        const rowsRes = await query(
          `SELECT ${TEMPLATE_SELECT} FROM message_templates WHERE ${scopeWhere}${qClause}${orderBy} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, lp.limit, lp.offset]
        );
        return sendSuccess(res, {
          message: 'Message templates retrieved.',
          data: paginatedData(rowsRes.rows.map(formatTemplateRow), countRes.rows[0]?.total, lp),
        });
      }

      const tplRes = req.isPlatformScope
        ? await query(
            `SELECT ${TEMPLATE_SELECT}
             FROM message_templates
             WHERE deleted_at IS NULL
               ${includeInactive ? '' : 'AND is_active = TRUE'}
               AND is_premade = TRUE
               AND client_id IS NULL
             ORDER BY id DESC`
          )
        : await query(
            `SELECT ${TEMPLATE_SELECT}
             FROM message_templates
             WHERE deleted_at IS NULL
               ${includeInactive ? '' : 'AND is_active = TRUE'}
               AND (is_premade = TRUE OR client_id = $1)
             ORDER BY is_premade DESC, id DESC`,
            [req.tenantId]
          );
      return sendSuccess(res, {
        message: 'Message templates retrieved.',
        data: tplRes.rows.map(formatTemplateRow),
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/',
  authenticate,
  resolveTemplateScope,
  requireModule(MODULE_KEYS.CAMPAIGNS),
  requirePermission(PERMISSIONS.CAMPAIGNS_ADD),
  validate({ body: z.record(z.any()) }),
  async (req, res, next) => {
    try {
      const payload = templateSchema.parse(normalizeTemplatePayload(req.body));
      const placeholders = extractPlaceholders(payload.body);
      const isPremade = Boolean(req.isPlatformScope);
      const dupTpl = await query(
        `SELECT id FROM message_templates
         WHERE deleted_at IS NULL AND is_premade = $1 AND ($1 = TRUE OR client_id = $2) AND LOWER(name) = LOWER($3)
         LIMIT 1`,
        [isPremade, isPremade ? null : req.tenantId, payload.name.trim()]
      );
      if (dupTpl.rowCount > 0) {
        throw new AppError('A template with this name already exists.', {
          statusCode: 409,
          code: 'ALREADY_REGISTERED',
          field: 'name',
        });
      }
      const initialTranslations = payload.translations && Object.keys(payload.translations).length > 0
        ? payload.translations
        : { [payload.language || 'en']: payload.body };
      const ins = await query(
        `INSERT INTO message_templates (client_id, name, body, placeholders, translations, is_active, is_premade, source_template_id, created_by)
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, $9)
         RETURNING *`,
        [
          isPremade ? null : req.tenantId,
          payload.name,
          payload.body,
          JSON.stringify(placeholders),
          JSON.stringify(initialTranslations),
          payload.isActive ?? true,
          isPremade,
          isPremade ? null : (payload.sourceTemplateId ?? null),
          req.auth.userId,
        ]
      );
      await recordAuditLog({
        clientId: isPremade ? null : req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: isPremade ? 'PREMADE_TEMPLATE_CREATED' : 'MESSAGE_TEMPLATE_CREATED',
        entityType: 'message_template',
        entityId: Number(ins.rows[0].id),
        metadata: { name: ins.rows[0].name, isPremade },
        req,
      });
      return sendSuccess(res, { statusCode: 201, message: 'Message template created.', data: formatTemplateRow(ins.rows[0]) });
    } catch (err) {
      return next(err);
    }
  }
);

// Clone a visible template (premade or own custom) into a workspace copy.
router.post(
  '/:id/clone',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CAMPAIGNS),
  requirePermission(PERMISSIONS.CAMPAIGNS_ADD),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const sourceId = Number(req.params.id);
      const src = await query(
        `SELECT ${TEMPLATE_SELECT} FROM message_templates
         WHERE id = $1 AND deleted_at IS NULL
           AND (is_premade = TRUE OR client_id = $2)`,
        [sourceId, req.tenantId]
      );
      if (src.rowCount === 0) {
        throw new AppError('Template not found.', { statusCode: 404, code: 'TEMPLATE_NOT_FOUND' });
      }
      const s = src.rows[0];
      const payload = templateSchema.partial().parse(normalizeTemplatePayload(req.body || {}));
      const name = payload.name ?? `${s.name} (Custom)`;
      const body = payload.body ?? s.body;
      if (!String(body || '').trim()) {
        throw new AppError('Template message cannot be empty.', { statusCode: 400, code: 'VALIDATION_ERROR' });
      }
      const placeholders = payload.body ? extractPlaceholders(payload.body) : s.placeholders;
      const clonedTranslations =
        payload.translations && Object.keys(payload.translations).length > 0
          ? payload.translations
          : s.translations && typeof s.translations === 'object'
            ? { ...s.translations, [payload.language || 'en']: body }
            : { [payload.language || 'en']: body };
      const ins = await query(
        `INSERT INTO message_templates (client_id, name, body, placeholders, translations, is_active, is_premade, source_template_id, created_by)
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, FALSE, $7, $8)
         RETURNING *`,
        [
          req.tenantId,
          name,
          body,
          JSON.stringify(placeholders ?? []),
          JSON.stringify(clonedTranslations),
          payload.isActive ?? true,
          sourceId,
          req.auth.userId,
        ]
      );
      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'MESSAGE_TEMPLATE_CLONED',
        entityType: 'message_template',
        entityId: Number(ins.rows[0].id),
        metadata: { sourceTemplateId: sourceId, name: ins.rows[0].name },
        req,
      });
      return sendSuccess(res, { statusCode: 201, message: 'Custom template saved.', data: formatTemplateRow(ins.rows[0]) });
    } catch (err) {
      return next(err);
    }
  }
);

router.put(
  '/:id',
  authenticate,
  resolveTemplateScope,
  requireModule(MODULE_KEYS.CAMPAIGNS),
  requirePermission(PERMISSIONS.CAMPAIGNS_EDIT),
  validate({ params: idParamSchema, body: z.record(z.any()) }),
  async (req, res, next) => {
    try {
      const payload = templateSchema.partial().parse(normalizeTemplatePayload(req.body));
      const placeholders = payload.body ? extractPlaceholders(payload.body) : null;
      const isPremadeScope = Boolean(req.isPlatformScope);
      const tplId = Number(req.params.id);
      if (payload.name) {
        const dupTpl = await query(
          `SELECT id FROM message_templates
           WHERE deleted_at IS NULL AND is_premade = $1 AND ($1 = TRUE OR client_id = $2) AND LOWER(name) = LOWER($3) AND id <> $4
           LIMIT 1`,
          [isPremadeScope, isPremadeScope ? null : req.tenantId, payload.name.trim(), tplId]
        );
        if (dupTpl.rowCount > 0) {
          throw new AppError('A template with this name already exists.', {
            statusCode: 409,
            code: 'ALREADY_REGISTERED',
            field: 'name',
          });
        }
      }
      if (req.body?.expectedUpdatedAt !== undefined && req.body?.expectedUpdatedAt !== null && req.body?.expectedUpdatedAt !== '') {
        const curTpl = isPremadeScope
          ? await query(
              `SELECT updated_at FROM message_templates WHERE id = $1 AND client_id IS NULL AND is_premade = TRUE AND deleted_at IS NULL`,
              [tplId]
            )
          : await query(
              `SELECT updated_at FROM message_templates WHERE id = $1 AND client_id = $2 AND is_premade = FALSE AND deleted_at IS NULL`,
              [tplId, req.tenantId]
            );
        if (curTpl.rowCount === 0) {
          throw new AppError(
            isPremadeScope ? 'Premade message template not found.' : 'Custom message template not found.',
            { statusCode: 404, code: 'TEMPLATE_NOT_FOUND' }
          );
        }
        assertExpectedUpdatedAt(curTpl.rows[0].updated_at, req.body.expectedUpdatedAt);
      }
      // Workspace users edit only their own custom templates; Super Admin (platform scope) edits premade templates.
      const translationsJson = payload.translations ? JSON.stringify(payload.translations) : null;
      const up = isPremadeScope
        ? await query(
            `UPDATE message_templates
             SET name = COALESCE($1, name),
                 body = COALESCE($2, body),
                 placeholders = COALESCE($3::jsonb, placeholders),
                 translations = COALESCE($4::jsonb, translations),
                 is_active = COALESCE($5, is_active),
                 updated_at = NOW()
             WHERE id = $6 AND client_id IS NULL AND is_premade = TRUE AND deleted_at IS NULL
             RETURNING *`,
            [
              payload.name ?? null,
              payload.body ?? null,
              placeholders ? JSON.stringify(placeholders) : null,
              translationsJson,
              payload.isActive ?? null,
              Number(req.params.id),
            ]
          )
        : await query(
            `UPDATE message_templates
             SET name = COALESCE($1, name),
                 body = COALESCE($2, body),
                 placeholders = COALESCE($3::jsonb, placeholders),
                 translations = COALESCE($4::jsonb, translations),
                 is_active = COALESCE($5, is_active),
                 updated_at = NOW()
             WHERE id = $6 AND client_id = $7 AND is_premade = FALSE AND deleted_at IS NULL
             RETURNING *`,
            [
              payload.name ?? null,
              payload.body ?? null,
              placeholders ? JSON.stringify(placeholders) : null,
              translationsJson,
              payload.isActive ?? null,
              Number(req.params.id),
              req.tenantId,
            ]
          );
      if (up.rowCount === 0) {
        throw new AppError(
          isPremadeScope ? 'Premade message template not found.' : 'Custom message template not found.',
          { statusCode: 404, code: 'TEMPLATE_NOT_FOUND' }
        );
      }
      await recordAuditLog({
        clientId: isPremadeScope ? null : req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: isPremadeScope ? 'PREMADE_TEMPLATE_UPDATED' : 'MESSAGE_TEMPLATE_UPDATED',
        entityType: 'message_template',
        entityId: Number(up.rows[0].id),
        metadata: { name: up.rows[0].name, isPremade: isPremadeScope },
        req,
      });
      return sendSuccess(res, { message: 'Message template updated.', data: formatTemplateRow(up.rows[0]) });
    } catch (err) {
      return next(err);
    }
  }
);

router.delete(
  '/:id',
  authenticate,
  resolveTemplateScope,
  requireModule(MODULE_KEYS.CAMPAIGNS),
  requirePermission(PERMISSIONS.CAMPAIGNS_EDIT),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const isPremadeScope = Boolean(req.isPlatformScope);
      const up = isPremadeScope
        ? await query(
            `UPDATE message_templates SET is_active = FALSE, deleted_at = NOW(), updated_at = NOW()
             WHERE id = $1 AND client_id IS NULL AND is_premade = TRUE AND deleted_at IS NULL RETURNING id`,
            [Number(req.params.id)]
          )
        : await query(
            `UPDATE message_templates SET is_active = FALSE, deleted_at = NOW(), updated_at = NOW()
             WHERE id = $1 AND client_id = $2 AND is_premade = FALSE AND deleted_at IS NULL RETURNING id`,
            [Number(req.params.id), req.tenantId]
          );
      if (up.rowCount === 0) {
        throw new AppError(
          isPremadeScope ? 'Premade message template not found.' : 'Custom message template not found.',
          { statusCode: 404, code: 'TEMPLATE_NOT_FOUND' }
        );
      }
      await recordAuditLog({
        clientId: isPremadeScope ? null : req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: isPremadeScope ? 'PREMADE_TEMPLATE_DELETED' : 'MESSAGE_TEMPLATE_DELETED',
        entityType: 'message_template',
        entityId: Number(up.rows[0].id),
        req,
      });
      return sendSuccess(res, { message: 'Message template deleted.' });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/translate',
  authenticate,
  translateLimiter,
  validate({ body: translateSchema }),
  async (req, res, next) => {
    try {
      const payload = translateSchema.parse(req.body || {});
      const result = await translateTemplateText(payload);
      return sendSuccess(res, {
        message: 'Template translated.',
        data: result,
      });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
