import { Router } from 'express';
import { z } from 'zod';
import { resolveSidebarConfig, resolveSidebarLabels, SIDEBAR_KEYS, USER_ROLES } from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { requireRole } from '../../middlewares/permission.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { invalidateAuthContextClient } from '../../services/authContextCache.js';
import {
  buildStoredSidebarPayload,
  ensureSidebarSchema,
  getGlobalSidebarConfig,
  sanitizeConfigObject,
} from '../../services/sidebarSettings.service.js';
import { AppError } from '../../utils/appError.js';
import { sendSuccess } from '../../utils/apiResponse.js';

const router = Router();
router.use(authenticate, requireRole(USER_ROLES.SUPER_ADMIN));

const optionalClientIdSchema = z
  .union([
    z.number().int().positive(),
    z.string().trim().regex(/^\d+$/, 'clientId must be a positive integer').transform(Number),
  ])
  .nullable()
  .optional();

const sidebarConfigSchema = z.record(z.enum(SIDEBAR_KEYS), z.boolean()).optional().default({});
const sidebarLabelsSchema = z.record(z.enum(SIDEBAR_KEYS), z.string().trim().max(60)).optional().default({});

const updateSidebarSchema = z.object({
  clientId: optionalClientIdSchema,
  sidebarConfig: sidebarConfigSchema,
  sidebarLabels: sidebarLabelsSchema,
  applyToAll: z.boolean().optional().default(false),
});

const resetSidebarSchema = z.object({
  clientId: optionalClientIdSchema,
});

function parseClientIdQuery(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    throw new AppError('Invalid clientId parameter.', { statusCode: 400, code: 'INVALID_CLIENT_ID' });
  }
  return num;
}

async function fetchClientSidebarRow(clientId) {
  const res = await query(
    `SELECT id, name, client_code, sidebar_config
     FROM clients
     WHERE id = $1 AND deleted_at IS NULL
     LIMIT 1`,
    [clientId]
  );
  if (res.rowCount === 0) {
    throw new AppError('Client organization not found.', { statusCode: 404, code: 'CLIENT_NOT_FOUND' });
  }
  return res.rows[0];
}

function formatSidebarResponse({ scope, client = null, globalConfig, orgOverride }) {
  const globalLabels = globalConfig?.labels || {};
  const orgOverrideLabels = orgOverride?.labels || {};
  return {
    scope,
    clientId: client ? Number(client.id) : null,
    ...(client ? { clientName: client.name, clientCode: client.client_code } : {}),
    globalConfig,
    orgOverride,
    effectiveConfig: resolveSidebarConfig(globalConfig, orgOverride),
    globalLabels,
    orgOverrideLabels,
    effectiveLabels: resolveSidebarLabels(globalConfig, orgOverride),
  };
}

/**
 * @openapi
 * /admin/sidebar-settings:
 *   get:
 *     tags: [Super Admin]
 *     summary: Get global or organization-specific sidebar visibility settings
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: clientId
 *         required: false
 *         schema: { type: integer }
 *         description: Omit for Global Default; provide a client ID for organization override
 *     responses:
 *       200: { description: Sidebar settings retrieved }
 *       403: { description: Super Admin access required }
 *       404: { description: Client organization not found }
 */
const sidebarQuerySchema = z.object({
  clientId: optionalClientIdSchema,
});

router.get('/', validate({ query: sidebarQuerySchema }), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    const clientId = parseClientIdQuery(req.query.clientId);
    const globalConfig = await getGlobalSidebarConfig();

    if (!clientId) {
      return sendSuccess(res, {
        message: 'Global sidebar settings retrieved.',
        data: formatSidebarResponse({
          scope: 'global',
          globalConfig,
          orgOverride: {},
        }),
      });
    }

    const client = await fetchClientSidebarRow(clientId);
    const orgOverride = sanitizeConfigObject(client.sidebar_config);
    return sendSuccess(res, {
      message: 'Organization sidebar settings retrieved.',
      data: formatSidebarResponse({
        scope: 'organization',
        client,
        globalConfig,
        orgOverride,
      }),
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/sidebar-settings:
 *   put:
 *     tags: [Super Admin]
 *     summary: Update global default or organization-specific sidebar visibility settings
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [sidebarConfig]
 *             properties:
 *               clientId: { type: integer, nullable: true }
 *               sidebarConfig: { type: object, additionalProperties: { type: boolean } }
 *               applyToAll: { type: boolean, default: false }
 *     responses:
 *       200: { description: Sidebar settings saved }
 *       400: { description: Invalid sidebar key or payload }
 *       403: { description: Super Admin access required }
 *       404: { description: Client organization not found }
 */
router.put('/', validate({ body: updateSidebarSchema }), async (req, res, next) => {
  try {
    await ensureSidebarSchema();
    const { clientId, sidebarConfig, sidebarLabels, applyToAll } = updateSidebarSchema.parse(req.body || {});
    const storedPayload = buildStoredSidebarPayload(sidebarConfig, sidebarLabels);

    if (!clientId) {
      await withTransaction(async (tx) => {
        await tx.query(
          `INSERT INTO platform_sidebar_settings (slug, sidebar_config, updated_by, updated_at)
           VALUES ('default', $1::jsonb, $2, NOW())
           ON CONFLICT (slug)
           DO UPDATE SET
             sidebar_config = EXCLUDED.sidebar_config,
             updated_by = EXCLUDED.updated_by,
             updated_at = NOW()`,
          [JSON.stringify(storedPayload), req.auth.userId]
        );
        if (applyToAll) {
          await tx.query(
            `UPDATE clients SET sidebar_config = '{}'::jsonb, updated_at = NOW() WHERE deleted_at IS NULL`
          );
        }
      });

      invalidateAuthContextClient(null);

      await recordAuditLog({
        clientId: null,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'sidebar_settings_updated',
        entityType: 'platform_sidebar_settings',
        entityId: null,
        metadata: { scope: 'global', applyToAll: Boolean(applyToAll), sidebarConfig: storedPayload },
        req,
      });

      return sendSuccess(res, {
        message: applyToAll
          ? 'Global sidebar settings saved and applied to all organizations.'
          : 'Global sidebar settings saved.',
        data: formatSidebarResponse({
          scope: 'global',
          globalConfig: storedPayload,
          orgOverride: {},
        }),
      });
    }

    const client = await fetchClientSidebarRow(clientId);
    await query(
      `UPDATE clients SET sidebar_config = $1::jsonb, updated_at = NOW() WHERE id = $2 AND deleted_at IS NULL`,
      [JSON.stringify(storedPayload), clientId]
    );
    invalidateAuthContextClient(clientId);

    const globalConfig = await getGlobalSidebarConfig();

    await recordAuditLog({
      clientId,
      actorType: req.auth.actorType,
      actorId: req.auth.userId,
      action: 'sidebar_settings_updated',
      entityType: 'client',
      entityId: clientId,
      metadata: { scope: clientId, clientId, sidebarConfig: storedPayload },
      req,
    });

    return sendSuccess(res, {
      message: `Sidebar override saved for ${client.name}.`,
      data: formatSidebarResponse({
        scope: 'organization',
        client,
        globalConfig,
        orgOverride: storedPayload,
      }),
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /admin/sidebar-settings/reset:
 *   post:
 *     tags: [Super Admin]
 *     summary: Reset organization override to Global Default, or reset Global Default to all visible
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               clientId: { type: integer, nullable: true }
 *     responses:
 *       200: { description: Sidebar settings reset }
 *       403: { description: Super Admin access required }
 *       404: { description: Client organization not found }
 */
router.post('/reset', validate({ body: resetSidebarSchema }), async (req, res, next) => {
  try {
    await ensureSidebarSchema();
    const { clientId } = resetSidebarSchema.parse(req.body || {});

    if (!clientId) {
      await query(
        `INSERT INTO platform_sidebar_settings (slug, sidebar_config, updated_by, updated_at)
         VALUES ('default', '{}'::jsonb, $1, NOW())
         ON CONFLICT (slug)
         DO UPDATE SET
           sidebar_config = '{}'::jsonb,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()`,
        [req.auth.userId]
      );
      invalidateAuthContextClient(null);

      await recordAuditLog({
        clientId: null,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'sidebar_settings_updated',
        entityType: 'platform_sidebar_settings',
        entityId: null,
        metadata: { scope: 'global', reset: true },
        req,
      });

      return sendSuccess(res, {
        message: 'Global sidebar settings reset to defaults.',
        data: formatSidebarResponse({
          scope: 'global',
          globalConfig: {},
          orgOverride: {},
        }),
      });
    }

    const client = await fetchClientSidebarRow(clientId);
    await query(
      `UPDATE clients SET sidebar_config = '{}'::jsonb, updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL`,
      [clientId]
    );
    invalidateAuthContextClient(clientId);

    const globalConfig = await getGlobalSidebarConfig();

    await recordAuditLog({
      clientId,
      actorType: req.auth.actorType,
      actorId: req.auth.userId,
      action: 'sidebar_settings_updated',
      entityType: 'client',
      entityId: clientId,
      metadata: { scope: clientId, clientId, reset: true },
      req,
    });

    return sendSuccess(res, {
      message: `${client.name} reset to Global Default sidebar.`,
      data: formatSidebarResponse({
        scope: 'organization',
        client,
        globalConfig,
        orgOverride: {},
      }),
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
