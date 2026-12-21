import { USER_ROLES } from '@social-hub/shared';
import { query } from '../config/db.js';
import { AppError } from '../utils/appError.js';

/**
 * Enforces multi-tenant isolation.
 * - For Client Admin & Client Staff: tenantId is ALWAYS sourced strictly from req.auth.clientId
 *   (JWT + DB), ignoring any clientId in headers, query, or body.
 * - For Super Admin: has full platform powers and may target any active client via
 *   `x-client-id` header, `query.clientId`, or `body.clientId`.
 */
export async function requireTenant(req, _res, next) {
  try {
    if (!req.auth) {
      return next(
        new AppError('Authentication required before tenant resolution.', {
          statusCode: 401,
          code: 'UNAUTHORIZED',
        })
      );
    }

    if (req.auth.role === USER_ROLES.SUPER_ADMIN) {
      const requested =
        req.headers?.['x-client-id'] ||
        req.query?.clientId ||
        req.body?.clientId ||
        req.body?.client_id;

      const parsedId = Number(requested);
      if (!requested || !Number.isInteger(parsedId) || parsedId <= 0) {
        return next(
          new AppError('Please select a client workspace first.', {
            statusCode: 400,
            code: 'CLIENT_SELECTION_REQUIRED',
          })
        );
      }

      const clientRes = await query(
        `SELECT id FROM clients WHERE id = $1 AND deleted_at IS NULL`,
        [parsedId]
      );
      if (clientRes.rowCount === 0) {
        return next(
          new AppError('Selected client workspace does not exist.', {
            statusCode: 404,
            code: 'CLIENT_NOT_FOUND',
          })
        );
      }

      req.tenantId = parsedId;
      return next();
    }

    if (!req.auth.clientId) {
      return next(
        new AppError('Tenant context missing for user.', {
          statusCode: 403,
          code: 'TENANT_CONTEXT_MISSING',
        })
      );
    }

    req.tenantId = req.auth.clientId;
    return next();
  } catch (err) {
    return next(err);
  }
}
