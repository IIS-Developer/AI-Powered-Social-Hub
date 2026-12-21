import { USER_ROLES } from '@social-hub/shared';
import { recordAuditLog } from '../services/audit.service.js';
import { AppError } from '../utils/appError.js';

const MODULE_FRIENDLY_NAMES = {
  dashboard: 'Overview',
  users: 'Team & Permissions',
  dynamic_fields: 'Custom Fields',
  contacts: 'Contacts & Groups',
  whatsapp: 'WhatsApp Accounts',
  campaigns: 'WhatsApp Campaigns',
  pdf_templates: 'Template Studio',
  pdf_generation: 'PDF Generation',
  pdf_delivery: 'Send PDFs',
  reports: 'Reports & Logs',
  whats_new: 'Product Updates',
};

const ACTION_FRIENDLY_VERBS = {
  view: 'view',
  add: 'create or add',
  edit: 'edit or update',
  delete: 'delete or remove',
  import: 'import',
  export: 'export',
  send: 'send',
};

function formatPermissionLabel(permissionCode) {
  const [mod, action] = String(permissionCode || '').split(':');
  const modName = MODULE_FRIENDLY_NAMES[mod] || mod.replace(/_/g, ' ');
  const verb = ACTION_FRIENDLY_VERBS[action] || action || 'access';
  return `${verb} ${modName}`;
}

export function requireRole(...allowedRoles) {
  return async (req, _res, next) => {
    if (req.auth?.role === USER_ROLES.SUPER_ADMIN) {
      return next();
    }
    if (!req.auth || !allowedRoles.includes(req.auth.role)) {
      await recordAuditLog({
        clientId: req.auth?.clientId || null,
        actorType: req.auth?.actorType || 'system',
        actorId: req.auth?.userId || null,
        action: 'ACCESS_DENIED_ROLE',
        entityType: 'route',
        metadata: { path: req.originalUrl, method: req.method, requiredRoles: allowedRoles },
        req,
      });
      return next(
        new AppError('You do not have the required role to perform this action.', {
          statusCode: 403,
          code: 'FORBIDDEN_ROLE',
        })
      );
    }
    return next();
  };
}

export function requireModule(moduleKey) {
  return async (req, _res, next) => {
    if (!req.auth) {
      return next(new AppError('Authentication required.', { statusCode: 401, code: 'UNAUTHORIZED' }));
    }
    if (req.auth.role === USER_ROLES.SUPER_ADMIN) {
      return next();
    }
    if (!req.auth.enabledModules.includes(moduleKey)) {
      await recordAuditLog({
        clientId: req.auth.clientId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'ACCESS_DENIED_MODULE_DISABLED',
        entityType: 'module',
        metadata: { moduleKey, path: req.originalUrl },
        req,
      });
      const moduleName = MODULE_FRIENDLY_NAMES[moduleKey] || String(moduleKey || '').replace(/_/g, ' ');
      return next(
        new AppError(`${moduleName} is not enabled for your workspace. Please contact your administrator.`, {
          statusCode: 403,
          code: 'MODULE_DISABLED',
        })
      );
    }
    return next();
  };
}

export function requirePermission(permissionCode) {
  return async (req, _res, next) => {
    if (!req.auth) {
      return next(new AppError('Authentication required.', { statusCode: 401, code: 'UNAUTHORIZED' }));
    }
    if (req.auth.role === USER_ROLES.SUPER_ADMIN) {
      return next();
    }
    if (!req.auth.permissions.includes(permissionCode)) {
      await recordAuditLog({
        clientId: req.auth.clientId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'ACCESS_DENIED_PERMISSION',
        entityType: 'permission',
        metadata: { permissionCode, path: req.originalUrl, method: req.method },
        req,
      });
      return next(
        new AppError(`You don't have permission to ${formatPermissionLabel(permissionCode)}. Contact your workspace administrator to request access.`, {
          statusCode: 403,
          code: 'FORBIDDEN_PERMISSION',
        })
      );
    }
    return next();
  };
}

export function requireAnyPermission(...permissionCodes) {
  return async (req, _res, next) => {
    if (!req.auth) {
      return next(new AppError('Authentication required.', { statusCode: 401, code: 'UNAUTHORIZED' }));
    }
    if (req.auth.role === USER_ROLES.SUPER_ADMIN) {
      return next();
    }
    const held = req.auth.permissions || [];
    if (!permissionCodes.some((code) => held.includes(code))) {
      await recordAuditLog({
        clientId: req.auth.clientId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'ACCESS_DENIED_PERMISSION',
        entityType: 'permission',
        metadata: { permissionCodes, path: req.originalUrl, method: req.method },
        req,
      });
      return next(
        new AppError(`You don't have permission to ${formatPermissionLabel(permissionCodes[0])}. Contact your workspace administrator to request access.`, {
          statusCode: 403,
          code: 'FORBIDDEN_PERMISSION',
        })
      );
    }
    return next();
  };
}
