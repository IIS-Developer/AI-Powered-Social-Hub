import { Router } from 'express';
import { z } from 'zod';
import { MODULE_KEYS, PERMISSIONS } from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { requireModule, requirePermission } from '../../middlewares/permission.middleware.js';
import { requireTenant } from '../../middlewares/tenant.middleware.js';
import { idParamSchema } from '@social-hub/shared';
import { validate } from '../../middlewares/validate.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { invalidateAuthContextClient } from '../../services/authContextCache.js';
import { AppError } from '../../utils/appError.js';
import { assertExpectedUpdatedAt } from '../../utils/concurrency.js';
import { sendSuccess } from '../../utils/apiResponse.js';

const router = Router();

const createRoleSchema = z.object({
  roleKey: z.string().trim().min(2).max(64).regex(/^[a-z0-9_]+$/),
  name: z.string().trim().min(2).max(100),
  description: z.string().max(300).optional(),
  permissionCodes: z.array(z.string()).default([]),
});

const assignPermsSchema = z.object({
  permissionCodes: z.array(z.string()),
});

/**
 * @openapi
 * /roles:
 *   get:
 *     tags: [Roles]
 *     summary: List tenant-scoped roles and assigned permissions plus catalog
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Roles and permissions
 */
router.get(
  '/',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.USERS),
  requirePermission(PERMISSIONS.USERS_VIEW),
  validate({ noInput: true }),
  async (req, res, next) => {
    try {
      const [rolesRes, allPermsRes] = await Promise.all([
        query(
          `SELECT r.id, r.role_key, r.name, r.description, r.is_system_role,
                  COALESCE(
                    json_agg(p.code ORDER BY p.code) FILTER (WHERE p.id IS NOT NULL),
                    '[]'::json
                  ) AS permissions
           FROM roles r
           LEFT JOIN role_permissions rp ON rp.role_id = r.id
           LEFT JOIN permissions p ON p.id = rp.permission_id
           WHERE r.client_id = $1 AND r.is_active = TRUE
           GROUP BY r.id
           ORDER BY r.id ASC`,
          [req.tenantId]
        ),
        query(`SELECT id, module_key, action_key, code, description FROM permissions ORDER BY module_key, id`),
      ]);

      return sendSuccess(res, {
        message: 'Tenant roles retrieved.',
        data: rolesRes.rows,
        meta: { allPermissions: allPermsRes.rows },
      });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /roles:
 *   post:
 *     tags: [Roles]
 *     summary: Create a tenant-scoped custom role
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Role created }
 * /roles/{id}/permissions:
 *   put:
 *     tags: [Roles]
 *     summary: Assign module permissions to a role
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Role permissions updated }
 */
router.post(
  '/',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.USERS),
  requirePermission(PERMISSIONS.USERS_ADD),
  validate({ body: createRoleSchema }),
  async (req, res, next) => {
    try {
      const payload = createRoleSchema.parse(req.body);
      const created = await withTransaction(async (tx) => {
        const ins = await tx.query(
          `INSERT INTO roles (client_id, role_key, name, description, is_system_role, is_active)
           VALUES ($1, $2, $3, $4, FALSE, TRUE)
           RETURNING *`,
          [req.tenantId, payload.roleKey, payload.name, payload.description || null]
        );
        const role = ins.rows[0];
        if (payload.permissionCodes.length > 0) {
          await tx.query(
            `INSERT INTO role_permissions (role_id, permission_id)
             SELECT $1, id FROM permissions WHERE code = ANY($2::text[])`,
            [role.id, payload.permissionCodes]
          );
        }
        return role;
      });
      return sendSuccess(res, { statusCode: 201, message: 'Role created.', data: created });
    } catch (err) {
      return next(err);
    }
  }
);

router.put(
  '/:id/permissions',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.USERS),
  requirePermission(PERMISSIONS.USERS_EDIT),
  validate({ params: idParamSchema, body: assignPermsSchema }),
  async (req, res, next) => {
    try {
      const roleId = Number(req.params.id);
      const { permissionCodes } = assignPermsSchema.parse(req.body);

      const roleCheck = await query(
        `SELECT id, name, updated_at FROM roles WHERE id = $1 AND client_id = $2 AND is_active = TRUE`,
        [roleId, req.tenantId]
      );
      if (roleCheck.rowCount === 0) {
        throw new AppError('Role not found for this client.', { statusCode: 404, code: 'ROLE_NOT_FOUND' });
      }
      assertExpectedUpdatedAt(roleCheck.rows[0].updated_at, req.body?.expectedUpdatedAt);

      await withTransaction(async (tx) => {
        await tx.query(`DELETE FROM role_permissions WHERE role_id = $1`, [roleId]);
        if (permissionCodes.length > 0) {
          await tx.query(
            `INSERT INTO role_permissions (role_id, permission_id)
             SELECT $1, id FROM permissions WHERE code = ANY($2::text[])`,
            [roleId, permissionCodes]
          );
        }
        await tx.query(`UPDATE roles SET updated_at = NOW() WHERE id = $1 AND client_id = $2`, [roleId, req.tenantId]);
      });
      invalidateAuthContextClient(req.tenantId);

      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'ROLE_PERMISSIONS_UPDATED',
        entityType: 'role',
        entityId: roleId,
        metadata: { count: permissionCodes.length },
        req,
      });

      return sendSuccess(res, {
        message: 'Role permissions updated.',
        data: { roleId, permissions: permissionCodes },
      });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
