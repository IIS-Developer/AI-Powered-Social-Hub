import { Router } from 'express';
import { z } from 'zod';
import {
  DEFAULT_LANDING_CONTENT,
  mergeLandingContent,
  USER_ROLES,
} from '@social-hub/shared';
import { query } from '../../config/db.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { requireRole } from '../../middlewares/permission.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { sendSuccess } from '../../utils/apiResponse.js';

const SETTING_KEY = 'landing_page_content';

const updateLandingSchema = z.object({
  content: z.record(z.string(), z.unknown()),
});

async function fetchStoredLandingContent() {
  const res = await query(
    `SELECT setting_value, updated_at
     FROM system_settings
     WHERE setting_key = $1
     LIMIT 1`,
    [SETTING_KEY]
  );
  const row = res.rows[0];
  return {
    content: mergeLandingContent(row?.setting_value || null),
    updatedAt: row?.updated_at || null,
  };
}

export const publicLandingRouter = Router();

const workspaceSlugParamsSchema = z.object({
  slug: z.string().trim().min(1).max(64).regex(/^[a-z0-9-]+$/i, 'Invalid workspace slug.'),
});

publicLandingRouter.get('/landing-content', validate({ noInput: true }), async (_req, res, next) => {
  try {
    res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    const data = await fetchStoredLandingContent();
    return sendSuccess(res, {
      message: 'Landing content retrieved.',
      data,
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /public/workspace/{slug}:
 *   get:
 *     tags: [Public]
 *     summary: Public workspace lookup by shop slug (no auth required)
 *     parameters:
 *       - in: path
 *         name: slug
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200: { description: Workspace public metadata }
 *       404: { description: Workspace not found }
 */
publicLandingRouter.get('/workspace/:slug', validate({ params: workspaceSlugParamsSchema }), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const wsRes = await query(
      `SELECT client_code AS slug, name, status, is_active
       FROM clients
       WHERE LOWER(client_code) = LOWER($1) AND deleted_at IS NULL
       LIMIT 1`,
      [slug]
    );
    if (wsRes.rowCount === 0) {
      return res.status(404).json({
        success: false,
        error: { code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' },
      });
    }
    const row = wsRes.rows[0];
    return sendSuccess(res, {
      message: 'Workspace retrieved.',
      data: {
        slug: row.slug,
        name: row.name,
        status: row.status,
        isActive: Boolean(row.is_active && row.status === 'active'),
      },
    });
  } catch (err) {
    return next(err);
  }
});

export const adminLandingRouter = Router();
adminLandingRouter.use(authenticate, requireRole(USER_ROLES.SUPER_ADMIN));

adminLandingRouter.get('/', validate({ noInput: true }), async (_req, res, next) => {
  try {
    const data = await fetchStoredLandingContent();
    return sendSuccess(res, {
      message: 'Landing content retrieved.',
      data: {
        ...data,
        defaults: DEFAULT_LANDING_CONTENT,
      },
    });
  } catch (err) {
    return next(err);
  }
});

adminLandingRouter.put('/', validate({ body: updateLandingSchema }), async (req, res, next) => {
  try {
    const parsed = updateLandingSchema.parse(req.body || {});
    const sanitized = mergeLandingContent(parsed.content);

    const upsertRes = await query(
      `INSERT INTO system_settings (setting_key, setting_value, description, updated_by, updated_at)
       VALUES ($1, $2::jsonb, $3, $4, NOW())
       ON CONFLICT (setting_key)
       DO UPDATE SET
         setting_value = EXCLUDED.setting_value,
         updated_by = EXCLUDED.updated_by,
         updated_at = NOW()
       RETURNING id, updated_at`,
      [
        SETTING_KEY,
        JSON.stringify(sanitized),
        'Public marketing landing page copy and sections',
        req.auth.userId,
      ]
    );

    const row = upsertRes.rows[0];

    await recordAuditLog({
      clientId: null,
      actorType: req.auth.actorType,
      actorId: req.auth.userId,
      action: 'LANDING_CONTENT_UPDATED',
      entityType: 'system_setting',
      entityId: row?.id ? Number(row.id) : null,
      metadata: { settingKey: SETTING_KEY },
      req,
    });

    return sendSuccess(res, {
      message: 'Landing page content saved.',
      data: {
        content: sanitized,
        updatedAt: row?.updated_at || new Date().toISOString(),
      },
    });
  } catch (err) {
    return next(err);
  }
});

adminLandingRouter.post('/reset', validate({ noInput: true }), async (req, res, next) => {
  try {
    await query(`DELETE FROM system_settings WHERE setting_key = $1`, [SETTING_KEY]);

    await recordAuditLog({
      clientId: null,
      actorType: req.auth.actorType,
      actorId: req.auth.userId,
      action: 'LANDING_CONTENT_RESET',
      entityType: 'system_setting',
      entityId: null,
      metadata: { settingKey: SETTING_KEY },
      req,
    });

    return sendSuccess(res, {
      message: 'Landing page content reset to defaults.',
      data: {
        content: mergeLandingContent(null),
        updatedAt: null,
      },
    });
  } catch (err) {
    return next(err);
  }
});
