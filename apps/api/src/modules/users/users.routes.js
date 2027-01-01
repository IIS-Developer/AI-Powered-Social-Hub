import { Router } from 'express';
import { z } from 'zod';
import { ACTOR_TYPES, idParamSchema, MODULE_KEYS, normalizeUsername, PERMISSIONS, USER_ROLES, usernameSchema, validateUsernameFormat } from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { checkClientLimit } from '../../middlewares/limit.middleware.js';
import { requireModule, requirePermission, requireRole } from '../../middlewares/permission.middleware.js';
import { createRateLimiter } from '../../middlewares/rateLimit.middleware.js';
import { requireTenant } from '../../middlewares/tenant.middleware.js';
import { listQuerySchema, validate } from '../../middlewares/validate.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { invalidateAuthContextUser } from '../../services/authContextCache.js';
import { loadUserPermissions } from '../../services/permissions.service.js';
import { ensureUsernameSchema } from '../../services/usernameSchema.service.js';
import { AppError } from '../../utils/appError.js';
import { assertExpectedUpdatedAt } from '../../utils/concurrency.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { hashPassword } from '../../utils/password.js';
import { normalizeIndianMobile } from '../../utils/phone.js';
import { parseListQuery, buildOrderBy, paginatedData, wantsPagination } from '../../utils/pagination.js';

const router = Router();
router.use(authenticate, requireRole(USER_ROLES.CLIENT_ADMIN));

const isClientStaff = (req) =>
  req.auth?.actorType === ACTOR_TYPES.CLIENT_USER && req.auth?.role === USER_ROLES.CLIENT_STAFF;

// Only Super Admin may create/assign the Client Admin role. Client Admins manage staff only.
const canAssignAdminRole = (req) => req.auth?.role === USER_ROLES.SUPER_ADMIN;

const isSelfTarget = (req, userId) =>
  req.auth?.actorType === ACTOR_TYPES.CLIENT_USER && Number(req.auth.userId) === Number(userId);

async function auditBlocked(req, action, metadata = {}) {
  await recordAuditLog({
    clientId: req.tenantId,
    actorType: req.auth.actorType,
    actorId: req.auth.userId,
    action,
    entityType: 'client_user',
    metadata: { path: req.originalUrl, method: req.method, ...metadata },
    req,
  });
}

async function fetchTargetUser(clientId, userId) {
  const res = await query(
    `SELECT id, username, user_type, is_active, updated_at FROM client_users WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL`,
    [userId, clientId]
  );
  return res.rows[0] || null;
}

const checkUsernameLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 30,
  message: 'Too many username checks. Please slow down.',
});

async function countOtherActiveAdmins(clientId, excludeUserId) {
  const res = await query(
    `SELECT COUNT(*)::int AS c FROM client_users
     WHERE client_id = $1 AND user_type = 'client_admin' AND is_active = TRUE AND deleted_at IS NULL AND id <> $2`,
    [clientId, excludeUserId]
  );
  return res.rows[0]?.c ?? 0;
}

const requiredMobileSchema = z.string().trim().transform((val, ctx) => {
  const normalized = normalizeIndianMobile(val);
  if (!normalized) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Enter a valid 10-digit mobile number for +91.',
    });
    return z.NEVER;
  }
  return normalized;
});

const optionalMobileSchema = z
  .string()
  .trim()
  .optional()
  .transform((val, ctx) => {
    if (val === undefined) return undefined;
    const normalized = normalizeIndianMobile(val);
    if (!normalized) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Enter a valid 10-digit mobile number for +91.',
      });
      return z.NEVER;
    }
    return normalized;
  });

const createUserSchema = z.object({
  fullName: z.string().trim().min(2).max(150),
  email: z.string().trim().email(),
  username: usernameSchema,
  mobile: requiredMobileSchema,
  password: z.string().min(6),
  userType: z.enum(['client_admin', 'client_staff']).default('client_staff'),
  roleId: z.number().int().positive().optional(),
});

const updateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(150).optional(),
  username: usernameSchema.optional(),
  mobile: optionalMobileSchema,
  userType: z.enum(['client_admin', 'client_staff']).optional(),
  isActive: z.boolean().optional(),
  roleId: z.number().int().positive().optional(),
  expectedUpdatedAt: z.string().optional(),
});

/**
 * @openapi
 * /users/check-username:
 *   get:
 *     tags: [Users]
 *     summary: Check global username availability
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: username
 *         required: true
 *         schema: { type: string }
 *       - in: query
 *         name: excludeUserId
 *         required: false
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Availability status }
 *       400: { description: Invalid username format }
 */
const checkUsernameQuerySchema = z.object({
  username: z.string().optional(),
  excludeUserId: z.string().optional(),
}).passthrough();
const usersListQuerySchema = listQuerySchema(['id', 'full_name', 'email', 'created_at'], 'id');
const deleteUserBodySchema = z.object({ expectedUpdatedAt: z.string().optional() }).passthrough();
const updateUserPermsBodySchema = z.object({
  overrides: z.array(z.object({ code: z.string().min(1), effect: z.enum(['allow', 'deny']) })).optional().default([]),
}).passthrough();

router.get(
  '/check-username',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.USERS),
  checkUsernameLimiter,
  validate({ query: checkUsernameQuerySchema }),
  async (req, res, next) => {
    try {
      await ensureUsernameSchema();
      const normalized = normalizeUsername(req.query.username);
      const formatErr = validateUsernameFormat(normalized);
      if (formatErr) {
        throw new AppError(formatErr, {
          statusCode: 400,
          code: 'INVALID_USERNAME',
          field: 'username',
        });
      }

      const rawExclude = req.query.excludeUserId;
      const excludeUserId = rawExclude !== undefined && rawExclude !== '' ? Number(rawExclude) : null;
      const existing =
        Number.isInteger(excludeUserId) && excludeUserId > 0
          ? await query(
              `SELECT 1 FROM client_users
               WHERE LOWER(username) = LOWER($1)
                 AND NOT (id = $2 AND client_id = $3)
               LIMIT 1`,
              [normalized, excludeUserId, req.tenantId]
            )
          : await query(
              `SELECT 1 FROM client_users WHERE LOWER(username) = LOWER($1) LIMIT 1`,
              [normalized]
            );

      return sendSuccess(res, {
        message: 'Username availability checked.',
        data: { available: existing.rowCount === 0 },
      });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /users:
 *   get:
 *     tags: [Users]
 *     summary: List staff and admin users for the active client tenant
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Users list
 */
router.get(
  '/',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.USERS),
  requirePermission(PERMISSIONS.USERS_VIEW),
  validate({ query: usersListQuerySchema }),
  async (req, res, next) => {
    try {
      const lp = parseListQuery(req, {
        sortMap: { id: 'u.id', full_name: 'u.full_name', email: 'u.email', created_at: 'u.created_at' },
        defaultSort: 'id',
        defaultLimit: 50,
      });
      const params = [req.tenantId];
      let where = 'u.client_id = $1 AND u.deleted_at IS NULL';
      if (lp.q) {
        params.push(`%${lp.q}%`);
        where += ` AND (u.full_name ILIKE $${params.length} OR u.email ILIKE $${params.length} OR u.username ILIKE $${params.length} OR u.mobile ILIKE $${params.length})`;
      }
      const paginated = wantsPagination(req) || !!lp.q;
      const orderBy = buildOrderBy(lp.sortExpr, lp.sortOrder, 'u.id ASC');

      const roleSubquery = `COALESCE(
                  (SELECT json_agg(json_build_object('id', r.id, 'roleKey', r.role_key, 'name', r.name))
                   FROM user_roles ur
                   JOIN roles r ON r.id = ur.role_id
                   WHERE ur.client_id = u.client_id AND ur.user_id = u.id),
                  '[]'::json
                ) AS roles`;

      if (paginated) {
        const countRes = await query(`SELECT COUNT(*)::int AS total FROM client_users u WHERE ${where}`, params);
        const rowsRes = await query(
          `SELECT u.id, u.client_id, u.full_name, u.email, u.username, u.mobile, u.user_type, u.is_active,
                  u.last_login_at, u.created_at, ${roleSubquery}
           FROM client_users u
           WHERE ${where}${orderBy} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, lp.limit, lp.offset]
        );
        return sendSuccess(res, {
          message: 'Users retrieved.',
          data: paginatedData(rowsRes.rows, countRes.rows[0]?.total, lp),
        });
      }

      const usersRes = await query(
        `SELECT u.id, u.client_id, u.full_name, u.email, u.username, u.mobile, u.user_type, u.is_active,
                u.last_login_at, u.created_at,
                ${roleSubquery}
         FROM client_users u
         WHERE u.client_id = $1 AND u.deleted_at IS NULL
         ORDER BY u.id ASC`,
        [req.tenantId]
      );
      return sendSuccess(res, { message: 'Users retrieved.', data: usersRes.rows });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /users:
 *   post:
 *     tags: [Users]
 *     summary: Create a staff or admin user within client user limits
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201:
 *         description: User created
 */
router.post(
  '/',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.USERS),
  requirePermission(PERMISSIONS.USERS_ADD),
  checkClientLimit('users', 1),
  validate({ body: createUserSchema }),
  async (req, res, next) => {
    try {
      await ensureUsernameSchema();
      const payload = createUserSchema.parse(req.body);

      const takenRes = await query(
        `SELECT 1 FROM client_users WHERE LOWER(username) = LOWER($1) LIMIT 1`,
        [payload.username]
      );
      if (takenRes.rowCount > 0) {
        throw new AppError('Username is already taken. Please choose a different username.', {
          statusCode: 409,
          code: 'USERNAME_TAKEN',
          field: 'username',
        });
      }

      // Non-Super-Admin actors may only manage client_staff — never create or
      // assign the Client Admin role (no promotion path for tenant admins).
      if (!canAssignAdminRole(req)) {
        let promotesToAdmin = payload.userType === USER_ROLES.CLIENT_ADMIN;
        if (!promotesToAdmin && payload.roleId) {
          const roleRes = await query(
            `SELECT role_key FROM roles WHERE id = $1 AND client_id = $2`,
            [payload.roleId, req.tenantId]
          );
          promotesToAdmin = roleRes.rows[0]?.role_key === USER_ROLES.CLIENT_ADMIN;
        }
        if (promotesToAdmin) {
          await auditBlocked(req, 'USER_ESCALATION_BLOCKED', {
            attemptedUserType: payload.userType,
            roleId: payload.roleId || null,
          });
          throw new AppError('Only Super Admin can create or assign the Client Admin role.', {
            statusCode: 403,
            code: 'FORBIDDEN_ESCALATION',
          });
        }
      }

      const pwHash = await hashPassword(payload.password);

      const dupUser = await query(
        `SELECT id FROM client_users WHERE client_id = $1 AND LOWER(email) = LOWER($2) AND deleted_at IS NULL LIMIT 1`,
        [req.tenantId, payload.email.trim()]
      );
      if (dupUser.rowCount > 0) {
        throw new AppError('A team member with this email is already registered.', {
          statusCode: 409,
          code: 'ALREADY_REGISTERED',
          field: 'email',
        });
      }

      const created = await withTransaction(async (tx) => {
        let targetRoleId = payload.roleId;
        let effectiveUserType = payload.userType;

        if (targetRoleId) {
          const validRole = await tx.query(
            `SELECT id, role_key FROM roles WHERE id = $1 AND client_id = $2 AND is_active = TRUE`,
            [targetRoleId, req.tenantId]
          );
          if (validRole.rowCount === 0) {
            throw new AppError('Role does not belong to this client.', { statusCode: 400, code: 'INVALID_ROLE' });
          }
          effectiveUserType = validRole.rows[0].role_key === 'client_admin' ? 'client_admin' : 'client_staff';
        } else {
          const fallbackRole = await tx.query(
            `SELECT id FROM roles WHERE client_id = $1 AND role_key = $2 LIMIT 1`,
            [req.tenantId, effectiveUserType === 'client_admin' ? 'client_admin' : 'campaign_operator']
          );
          targetRoleId = fallbackRole.rows[0]?.id ? Number(fallbackRole.rows[0].id) : null;
        }

        const ins = await tx.query(
          `INSERT INTO client_users (client_id, full_name, email, username, mobile, password_hash, user_type, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
           RETURNING id, client_id, full_name, email, username, mobile, user_type, is_active, created_at`,
          [req.tenantId, payload.fullName, payload.email.toLowerCase(), payload.username, payload.mobile || null, pwHash, effectiveUserType]
        );
        const user = ins.rows[0];

        if (targetRoleId) {
          await tx.query(
            `INSERT INTO user_roles (client_id, user_id, role_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
            [req.tenantId, user.id, targetRoleId]
          );
        }

        return user;
      });

      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'USER_CREATED',
        entityType: 'client_user',
        entityId: Number(created.id),
        metadata: { email: created.email, userType: created.user_type },
        req,
      });
      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'PASSWORD_CHANGED',
        entityType: 'client_user',
        entityId: Number(created.id),
        metadata: { method: 'admin_create_user', targetUserId: Number(created.id) },
        req,
      });

      return sendSuccess(res, { statusCode: 201, message: 'User created.', data: created });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /users/{id}:
 *   put:
 *     tags: [Users]
 *     summary: Update a staff or admin user and assigned role
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: User updated }
 *   delete:
 *     tags: [Users]
 *     summary: Soft-deactivate a user and revoke active sessions
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: User deactivated }
 * /users/{id}/permissions:
 *   get:
 *     tags: [Users]
 *     summary: Get per-user permission overrides
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: User permission overrides }
 *   put:
 *     tags: [Users]
 *     summary: Save per-user allow/deny permission overrides
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: User overrides saved }
 */
router.put(
  '/:id',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.USERS),
  requirePermission(PERMISSIONS.USERS_EDIT),
  validate({ params: idParamSchema, body: updateUserSchema }),
  async (req, res, next) => {
    try {
      await ensureUsernameSchema();
      const userId = Number(req.params.id);
      const payload = updateUserSchema.parse(req.body);

      if (isClientStaff(req) && payload.username !== undefined) {
        throw new AppError('Only workspace admins or Super Admin can change usernames.', {
          statusCode: 403,
          code: 'FORBIDDEN_ESCALATION',
        });
      }

      const target = await fetchTargetUser(req.tenantId, userId);
      if (!target) {
        throw new AppError('User not found.', { statusCode: 404, code: 'USER_NOT_FOUND' });
      }
      assertExpectedUpdatedAt(target.updated_at, payload.expectedUpdatedAt);

      if (payload.username !== undefined && payload.username !== target.username) {
        const takenRes = await query(
          `SELECT 1 FROM client_users WHERE LOWER(username) = LOWER($1) AND id <> $2 LIMIT 1`,
          [payload.username, userId]
        );
        if (takenRes.rowCount > 0) {
          throw new AppError('Username is already taken. Please choose a different username.', {
            statusCode: 409,
            code: 'USERNAME_TAKEN',
            field: 'username',
          });
        }
      }

      // Resolve the effective role/userType up-front — needed for guard checks.
      let roleRow = null;
      if (payload.roleId) {
        const validRole = await query(
          `SELECT id, role_key FROM roles WHERE id = $1 AND client_id = $2 AND is_active = TRUE`,
          [payload.roleId, req.tenantId]
        );
        if (validRole.rowCount === 0) {
          throw new AppError('Role does not belong to this client.', { statusCode: 400, code: 'INVALID_ROLE' });
        }
        roleRow = validRole.rows[0];
      }
      const roleDerivedType = roleRow
        ? (roleRow.role_key === USER_ROLES.CLIENT_ADMIN ? USER_ROLES.CLIENT_ADMIN : USER_ROLES.CLIENT_STAFF)
        : null;
      const effectiveUserType = roleDerivedType ?? payload.userType ?? null;
      const finalUserType = effectiveUserType ?? target.user_type;
      const staffActor = isClientStaff(req);
      const selfEdit = isSelfTarget(req, userId);
      const privilegedActor = canAssignAdminRole(req);

      // --- Privilege-escalation guards (non-Super-Admin actors) ---
      // Tenant admins manage client_staff only: they cannot modify other
      // Client Admin accounts, promote anyone to admin, or change their own
      // role/user type.
      if (!privilegedActor && target.user_type === USER_ROLES.CLIENT_ADMIN && !selfEdit) {
        await auditBlocked(req, 'USER_ESCALATION_BLOCKED', { targetUserId: userId, reason: 'modify_admin' });
        throw new AppError('Only Super Admin can modify Client Admin accounts.', {
          statusCode: 403,
          code: 'FORBIDDEN_ESCALATION',
        });
      }
      if (!privilegedActor) {
        if (payload.userType === USER_ROLES.CLIENT_ADMIN || roleRow?.role_key === USER_ROLES.CLIENT_ADMIN) {
          await auditBlocked(req, 'USER_ESCALATION_BLOCKED', { targetUserId: userId, reason: 'promote_to_admin' });
          throw new AppError('Only Super Admin can promote users to Client Admin.', {
            statusCode: 403,
            code: 'FORBIDDEN_ESCALATION',
          });
        }
        if (selfEdit && (payload.userType !== undefined || payload.roleId !== undefined)) {
          await auditBlocked(req, 'USER_ESCALATION_BLOCKED', { targetUserId: userId, reason: 'self_role_change' });
          throw new AppError('You cannot change your own role or user type.', {
            statusCode: 403,
            code: 'FORBIDDEN_ESCALATION',
          });
        }
      }

      // --- Self-lockout guard (any client user editing themselves) ---
      if (selfEdit) {
        const selfDemotion = target.user_type === USER_ROLES.CLIENT_ADMIN && finalUserType === USER_ROLES.CLIENT_STAFF;
        if (payload.isActive === false || selfDemotion) {
          await auditBlocked(req, 'USER_SELF_LOCKOUT_BLOCKED', { targetUserId: userId });
          throw new AppError('You cannot deactivate or demote your own account.', {
            statusCode: 400,
            code: 'SELF_LOCKOUT_PREVENTED',
          });
        }
      }

      // --- Client Admin deactivation guard: only Super Admin may set a Client Admin inactive ---
      // This covers the case where a client_admin tries to deactivate another admin
      // (not caught by the modify_admin guard above, which only fires for !selfEdit).
      if (!privilegedActor && payload.isActive === false && target.user_type === USER_ROLES.CLIENT_ADMIN) {
        await auditBlocked(req, 'USER_ESCALATION_BLOCKED', { targetUserId: userId, reason: 'deactivate_admin' });
        throw new AppError('Only Super Admin can deactivate Client Admin accounts.', {
          statusCode: 403,
          code: 'FORBIDDEN_ESCALATION',
        });
      }

      // --- Last-active-admin guard ---
      const removingActiveAdmin =
        target.user_type === USER_ROLES.CLIENT_ADMIN &&
        target.is_active === true &&
        (payload.isActive === false || finalUserType === USER_ROLES.CLIENT_STAFF);
      if (removingActiveAdmin) {
        const remaining = await countOtherActiveAdmins(req.tenantId, userId);
        if (remaining === 0) {
          await auditBlocked(req, 'USER_LAST_ADMIN_BLOCKED', { targetUserId: userId });
          throw new AppError('Cannot remove the last active Client Admin of this workspace.', {
            statusCode: 400,
            code: 'LAST_ADMIN_REQUIRED',
          });
        }
      }

      const updated = await withTransaction(async (tx) => {
        if (payload.roleId) {
          await tx.query(`DELETE FROM user_roles WHERE client_id = $1 AND user_id = $2`, [req.tenantId, userId]);
          await tx.query(
            `INSERT INTO user_roles (client_id, user_id, role_id) VALUES ($1, $2, $3)`,
            [req.tenantId, userId, payload.roleId]
          );
        } else if (payload.userType && payload.userType !== target.user_type) {
          // Keep user_roles in sync when userType changes without an explicit role.
          const syncRoleKey = payload.userType === USER_ROLES.CLIENT_ADMIN ? 'client_admin' : 'campaign_operator';
          const syncRole = await tx.query(
            `SELECT id FROM roles WHERE client_id = $1 AND role_key = $2 AND is_active = TRUE LIMIT 1`,
            [req.tenantId, syncRoleKey]
          );
          if (syncRole.rowCount > 0) {
            await tx.query(`DELETE FROM user_roles WHERE client_id = $1 AND user_id = $2`, [req.tenantId, userId]);
            await tx.query(
              `INSERT INTO user_roles (client_id, user_id, role_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
              [req.tenantId, userId, Number(syncRole.rows[0].id)]
            );
          }
        }

        const up = await tx.query(
          `UPDATE client_users
           SET full_name = COALESCE($1, full_name),
               username = COALESCE($2, username),
               mobile = CASE WHEN $3 = '' THEN NULL ELSE COALESCE($3, mobile) END,
               user_type = COALESCE($4, user_type),
               is_active = COALESCE($5, is_active),
               updated_at = NOW()
           WHERE id = $6 AND client_id = $7 AND deleted_at IS NULL
           RETURNING id, client_id, full_name, email, username, mobile, user_type, is_active`,
          [payload.fullName ?? null, payload.username ?? null, payload.mobile ?? null, effectiveUserType, payload.isActive ?? null, userId, req.tenantId]
        );
        if (up.rowCount === 0) {
          throw new AppError('User not found.', { statusCode: 404, code: 'USER_NOT_FOUND' });
        }

        if (payload.isActive === false) {
          await tx.query(
            `UPDATE user_devices SET is_active = FALSE, revoked_at = NOW(), refresh_token_hash = NULL
             WHERE client_id = $1 AND actor_type = 'client_user' AND actor_id = $2`,
            [req.tenantId, userId]
          );
        }

        return up.rows[0];
      });

      invalidateAuthContextUser(userId);

      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'USER_UPDATED',
        entityType: 'client_user',
        entityId: userId,
        metadata: {
          ...payload,
          ...(payload.username !== undefined && payload.username !== target.username
            ? { oldUsername: target.username, newUsername: payload.username }
            : {}),
        },
        req,
      });

      return sendSuccess(res, { message: 'User updated.', data: updated });
    } catch (err) {
      return next(err);
    }
  }
);

router.delete(
  '/:id',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.USERS),
  requirePermission(PERMISSIONS.USERS_DELETE),
  validate({ params: idParamSchema, body: deleteUserBodySchema }),
  async (req, res, next) => {
    try {
      const userId = Number(req.params.id);
      const target = await fetchTargetUser(req.tenantId, userId);
      if (!target) {
        throw new AppError('User not found.', { statusCode: 404, code: 'USER_NOT_FOUND' });
      }
      assertExpectedUpdatedAt(target.updated_at, req.body?.expectedUpdatedAt);

      if (!canAssignAdminRole(req) && target.user_type === USER_ROLES.CLIENT_ADMIN) {
        await auditBlocked(req, 'USER_ESCALATION_BLOCKED', { targetUserId: userId, reason: 'delete_admin' });
        throw new AppError('Only Super Admin can deactivate Client Admin accounts.', {
          statusCode: 403,
          code: 'FORBIDDEN_ESCALATION',
        });
      }

      if (isSelfTarget(req, userId)) {
        await auditBlocked(req, 'USER_SELF_LOCKOUT_BLOCKED', { targetUserId: userId });
        throw new AppError('You cannot deactivate your own account.', {
          statusCode: 400,
          code: 'SELF_LOCKOUT_PREVENTED',
        });
      }

      if (target.user_type === USER_ROLES.CLIENT_ADMIN && target.is_active === true) {
        const remaining = await countOtherActiveAdmins(req.tenantId, userId);
        if (remaining === 0) {
          await auditBlocked(req, 'USER_LAST_ADMIN_BLOCKED', { targetUserId: userId });
          throw new AppError('Cannot remove the last active Client Admin of this workspace.', {
            statusCode: 400,
            code: 'LAST_ADMIN_REQUIRED',
          });
        }
      }

      const updated = await query(
        `UPDATE client_users SET is_active = FALSE, deleted_at = NOW(), updated_at = NOW()
         WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL
         RETURNING id`,
        [userId, req.tenantId]
      );
      if (updated.rowCount === 0) {
        throw new AppError('User not found.', { statusCode: 404, code: 'USER_NOT_FOUND' });
      }
      await query(
        `UPDATE user_devices SET is_active = FALSE, revoked_at = NOW(), refresh_token_hash = NULL
         WHERE client_id = $1 AND actor_type = 'client_user' AND actor_id = $2`,
        [req.tenantId, userId]
      );
      invalidateAuthContextUser(userId);
      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'USER_DEACTIVATED',
        entityType: 'client_user',
        entityId: userId,
        req,
      });
      return sendSuccess(res, { message: 'User deactivated.' });
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  '/:id/permissions',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.USERS),
  requirePermission(PERMISSIONS.USERS_VIEW),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const userId = Number(req.params.id);
      const userCheck = await query(
        `SELECT id, user_type FROM client_users WHERE id = $1 AND client_id = $2`,
        [userId, req.tenantId]
      );
      if (userCheck.rowCount === 0) {
        throw new AppError('User not found for this workspace.', { statusCode: 404, code: 'USER_NOT_FOUND' });
      }
      const isAdmin = userCheck.rows[0].user_type === USER_ROLES.CLIENT_ADMIN;
      const permResult = await loadUserPermissions(req.tenantId, userId, userCheck.rows[0].user_type);
      const catalogRes = await query(`SELECT code FROM permissions ORDER BY code`);
      const allCodes = catalogRes.rows.map((r) => r.code);
      return sendSuccess(res, {
        message: 'User permissions retrieved.',
        data: {
          overrides: permResult.overrides,
          allowed: permResult.allowed,
          effectivePermissions: permResult.permissions,
          denied: permResult.denied,
          rolePermissions: permResult.rolePermissions,
          availablePermissions: allCodes,
          isAdmin,
        },
      });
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
  validate({ params: idParamSchema, body: updateUserPermsBodySchema }),
  async (req, res, next) => {
    try {
      const userId = Number(req.params.id);
      const userCheck = await query(
        `SELECT id, user_type FROM client_users WHERE id = $1 AND client_id = $2`,
        [userId, req.tenantId]
      );
      if (userCheck.rowCount === 0) {
        throw new AppError('User not found for this workspace.', { statusCode: 404, code: 'USER_NOT_FOUND' });
      }

      // Nobody may modify their own permission set.
      if (isSelfTarget(req, userId)) {
        await auditBlocked(req, 'USER_PERMISSION_SELF_EDIT_BLOCKED', { targetUserId: userId });
        throw new AppError('You cannot modify your own permissions.', {
          statusCode: 403,
          code: 'FORBIDDEN_ESCALATION',
        });
      }

      if (isClientStaff(req) && userCheck.rows[0].user_type === USER_ROLES.CLIENT_ADMIN) {
        await auditBlocked(req, 'USER_ESCALATION_BLOCKED', { targetUserId: userId, reason: 'modify_admin_perms' });
        throw new AppError('Staff users cannot modify Client Admin permissions.', {
          statusCode: 403,
          code: 'FORBIDDEN_ESCALATION',
        });
      }

      if (req.auth.role !== USER_ROLES.SUPER_ADMIN && userCheck.rows[0].user_type === USER_ROLES.CLIENT_ADMIN) {
        throw new AppError('Only Super Admin can restrict Client Admin permissions.', { statusCode: 403, code: 'ADMIN_PERMISSIONS_IMMUTABLE' });
      }
      const overrides = z
        .array(z.object({ code: z.string(), effect: z.enum(['allow', 'deny']) }))
        .parse(req.body?.overrides || []);

      // Non-Super-Admin actors (client_admin and client_staff) may only grant permissions
      // that are enabled for their workspace AND not denied to themselves.
      if (req.auth.role !== USER_ROLES.SUPER_ADMIN) {
        const held = new Set(req.auth.permissions || []);
        const enabledMods = new Set(req.auth.enabledModules || []);
        const overreach = overrides.filter((o) => {
          if (o.effect !== 'allow') return false;
          const mod = String(o.code || '').split(':')[0];
          return !held.has(o.code) || (mod && !enabledMods.has(mod));
        });
        if (overreach.length > 0) {
          await auditBlocked(req, 'USER_PERMISSION_GRANT_BLOCKED', {
            targetUserId: userId,
            codes: overreach.map((o) => o.code),
          });
          throw new AppError('You cannot grant permissions that are disabled or restricted for your account.', {
            statusCode: 403,
            code: 'FORBIDDEN_ESCALATION',
          });
        }
      }

      await withTransaction(async (tx) => {
        await tx.query(`DELETE FROM user_permission_overrides WHERE client_id = $1 AND user_id = $2`, [req.tenantId, userId]);
        for (const item of overrides) {
          await tx.query(
            `INSERT INTO user_permission_overrides (client_id, user_id, permission_id, effect)
             SELECT $1, $2, p.id, $3 FROM permissions p WHERE p.code = $4`,
            [req.tenantId, userId, item.effect, item.code]
          );
        }
      });

      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'USER_PERMISSION_OVERRIDES_UPDATED',
        entityType: 'client_user',
        entityId: userId,
        metadata: { count: overrides.length },
        req,
      });

      invalidateAuthContextUser(userId);
      return sendSuccess(res, { message: 'User permission overrides saved.', data: overrides });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
