import { Router } from 'express';
import { z } from 'zod';
import { resolveSidebarConfig, SIDEBAR_KEYS, USER_ROLES } from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { requireRole } from '../../middlewares/permission.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { invalidateAuthContextClient } from '../../services/authContextCache.js';
import { ensureSidebarSchema, getGlobalSidebarConfig, sanitizeConfigObject } from '../../services/sidebarSettings.service.js';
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

const sidebarConfigSchema = z.record(z.enum(SIDEBAR_KEYS), z.boolean());

const updateSidebarSchema = z.object({
  clientId: optionalClientIdSchema,
  sidebarConfig: sidebarConfigSchema,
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

router.get('/', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    const clientId = parseClientIdQuery(req.query.clientId);
    const globalConfig = await getGlobalSidebarConfig();

    if (!clientId) {
      return sendSuccess(res, {
        message: 'Global sidebar settings retrieved.',
        data: {
          scope: 'global',
          clientId: null,
          globalConfig,
          orgOverride: {},
          effectiveConfig: resolveSidebarConfig(globalConfig, {}),
        },
      });
    }

    const client = await fetchClientSidebarRow(clientId);
    const orgOverride = sanitizeConfigObject(client.sidebar_config);
    return sendSuccess(res, {
      message: 'Organization sidebar settings retrieved.',
      data: {
        scope: 'organization',
        clientId: Number(client.id),
        clientName: client.name,
        clientCode: client.client_code,
        globalConfig,
        orgOverride,
        effectiveConfig: resolveSidebarConfig(globalConfig, orgOverride),
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.put('/', async (req, res, next) => {
  try {
    await ensureSidebarSchema();
    const { clientId, sidebarConfig, applyToAll } = updateSidebarSchema.parse(req.body || {});
    const sanitized = sanitizeConfigObject(sidebarConfig);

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
          [JSON.stringify(sanitized), req.auth.userId]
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
        metadata: { scope: 'global', applyToAll: Boolean(applyToAll), sidebarConfig: sanitized },
        req,
      });

      return sendSuccess(res, {
        message: applyToAll
          ? 'Global sidebar settings saved and applied to all organizations.'
          : 'Global sidebar settings saved.',
        data: {
          scope: 'global',
          clientId: null,
          globalConfig: sanitized,
          orgOverride: {},
          effectiveConfig: resolveSidebarConfig(sanitized, {}),
        },
      });
    }

    const client = await fetchClientSidebarRow(clientId);
    await query(
      `UPDATE clients SET sidebar_config = $1::jsonb, updated_at = NOW() WHERE id = $2 AND deleted_at IS NULL`,
      [JSON.stringify(sanitized), clientId]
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
      metadata: { scope: clientId, clientId, sidebarConfig: sanitized },
      req,
    });

    return sendSuccess(res, {
      message: `Sidebar override saved for ${client.name}.`,
      data: {
        scope: 'organization',
        clientId: Number(client.id),
        clientName: client.name,
        clientCode: client.client_code,
        globalConfig,
        orgOverride: sanitized,
        effectiveConfig: resolveSidebarConfig(globalConfig, sanitized),
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/reset', async (req, res, next) => {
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
        message: 'Global sidebar settings reset to all visible.',
        data: {
          scope: 'global',
          clientId: null,
          globalConfig: {},
          orgOverride: {},
          effectiveConfig: resolveSidebarConfig({}, {}),
        },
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
      data: {
        scope: 'organization',
        clientId: Number(client.id),
        clientName: client.name,
        clientCode: client.client_code,
        globalConfig,
        orgOverride: {},
        effectiveConfig: resolveSidebarConfig(globalConfig, {}),
      },
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
