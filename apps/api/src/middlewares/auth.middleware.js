import { ACTOR_TYPES, USER_ROLES } from '@social-hub/shared';
import { query } from '../config/db.js';
import { getAuthContextCache, setAuthContextCache } from '../services/authContextCache.js';
import { loadUserPermissions } from '../services/permissions.service.js';
import { AppError } from '../utils/appError.js';
import { parseCookies, verifyAccessToken } from '../utils/jwt.js';

/**
 * Verifies Bearer access token (or HTTP-only session cookie), confirms active device session,
 * and loads current active status from PostgreSQL so deactivated users/clients are blocked immediately.
 */
export async function authenticate(req, _res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const cookies = parseCookies(req.headers.cookie);
    const portalHeader = req.headers['x-auth-portal'];
    let token = '';
    if (authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (portalHeader === 'admin') {
      token = String(cookies.sh_admin_access_token || '').trim();
    } else if (portalHeader === 'client') {
      token = String(cookies.sh_client_access_token || '').trim();
    } else {
      token = String(
        cookies.sh_client_access_token || cookies.sh_admin_access_token || cookies.sh_access_token || ''
      ).trim();
    }

    if (!token) {
      throw new AppError('Authentication token is required.', {
        statusCode: 401,
        code: 'UNAUTHORIZED',
      });
    }

    let decoded;
    try {
      decoded = verifyAccessToken(token);
    } catch {
      throw new AppError('Invalid or expired access token.', {
        statusCode: 401,
        code: 'INVALID_TOKEN',
      });
    }

    const { sub, actorType, sessionId } = decoded;
    if (!sub || !actorType || !sessionId) {
      throw new AppError('Malformed authentication token.', {
        statusCode: 401,
        code: 'INVALID_TOKEN',
      });
    }

    const isSuperAdminActor = actorType === ACTOR_TYPES.SUPER_ADMIN;

    // Session validity and the actor record are independent lookups keyed by
    // JWT claims — run them in parallel to save a round-trip per request.
    const [sessionResult, entityRes] = await Promise.all([
      query(
        `SELECT id, is_active, revoked_at,
                EXISTS (
                  SELECT 1 FROM user_devices newer
                  WHERE newer.actor_type = $2
                    AND newer.actor_id = $3
                    AND newer.id > $1
                    AND newer.is_active = TRUE
                    AND newer.revoked_at IS NULL
                ) AS replaced_by_newer
         FROM user_devices
         WHERE id = $1 AND actor_type = $2 AND actor_id = $3`,
        [sessionId, actorType, sub]
      ),
      isSuperAdminActor
        ? query(
            `SELECT id, full_name, email, is_active
             FROM system_admins WHERE id = $1`,
            [sub]
          )
        : query(
            `SELECT u.id, u.client_id, u.full_name, u.email, u.username, u.user_type, u.is_active, u.deleted_at,
                    c.client_code, c.name AS client_name, c.status AS client_status,
                    c.is_active AS client_is_active, c.deleted_at AS client_deleted_at
             FROM client_users u
             JOIN clients c ON c.id = u.client_id
             WHERE u.id = $1`,
            [sub]
          ),
    ]);
    const session = sessionResult.rows[0];
    if (!session || !session.is_active || session.revoked_at) {
      if (session?.replaced_by_newer) {
        throw new AppError('You were signed out because this account was logged in on another device.', {
          statusCode: 401,
          code: 'SESSION_REPLACED',
        });
      }
      throw new AppError('Session has ended. Please log in again.', {
        statusCode: 401,
        code: 'SESSION_REVOKED',
      });
    }

    if (isSuperAdminActor) {
      const admin = entityRes.rows[0];
      if (!admin || !admin.is_active) {
        throw new AppError('Super Admin account is inactive.', {
          statusCode: 403,
          code: 'ACCOUNT_INACTIVE',
        });
      }

      req.auth = {
        id: Number(admin.id),
        actorType: ACTOR_TYPES.SUPER_ADMIN,
        userId: Number(admin.id),
        clientId: null,
        role: USER_ROLES.SUPER_ADMIN,
        email: admin.email,
        fullName: admin.full_name,
        sessionId: Number(sessionId),
        permissions: ['*'],
        enabledModules: ['*'],
      };
      return next();
    }

    // Client user lookup + client active status check (fetched in parallel above)
    const user = entityRes.rows[0];

    if (!user || !user.is_active || user.deleted_at) {
      throw new AppError('User account is deactivated.', {
        statusCode: 403,
        code: 'ACCOUNT_DEACTIVATED',
      });
    }

    if (!user.client_is_active || user.client_status !== 'active' || user.client_deleted_at) {
      throw new AppError('Your organization account is currently suspended or inactive.', {
        statusCode: 403,
        code: 'CLIENT_INACTIVE',
      });
    }

    // Load effective permissions & enabled modules (cached 60s per user, invalidated on mutation)
    let permissions;
    let enabledModules;
    const cachedCtx = getAuthContextCache(actorType, sub);
    if (cachedCtx && cachedCtx.clientId === Number(user.client_id)) {
      permissions = cachedCtx.permissions;
      enabledModules = cachedCtx.enabledModules;
    } else {
      // Role-free model: admins get the full catalog, staff get only
      // explicit `allow` overrides (see services/permissions.service.js).
      const [permissionsArr, modRes] = await Promise.all([
        loadUserPermissions(user.client_id, user.id, user.user_type),
        query(
          `SELECT module_key FROM client_modules WHERE client_id = $1 AND is_enabled = TRUE`,
          [user.client_id]
        ),
      ]);
      permissions = permissionsArr.permissions;
      enabledModules = modRes.rows.map((r) => r.module_key);
      setAuthContextCache(actorType, sub, {
        clientId: user.client_id,
        permissions,
        enabledModules,
      });
    }

    req.auth = {
      id: Number(user.id),
      actorType: ACTOR_TYPES.CLIENT_USER,
      userId: Number(user.id),
      clientId: Number(user.client_id),
      clientCode: user.client_code,
      clientName: user.client_name,
      role: user.user_type,
      email: user.email,
      username: user.username || null,
      fullName: user.full_name,
      sessionId: Number(sessionId),
      permissions,
      enabledModules,
    };

    return next();
  } catch (err) {
    return next(err);
  }
}
