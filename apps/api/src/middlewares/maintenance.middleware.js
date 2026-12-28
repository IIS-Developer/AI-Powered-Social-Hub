import { AppError } from '../utils/appError.js';

let maintenanceActive = false;

export function isMaintenanceMode() {
  return maintenanceActive;
}

export function setMaintenanceMode(next) {
  maintenanceActive = Boolean(next);
}

/**
 * Blocks mutating API requests with 503 MAINTENANCE while a database restore
 * is executing. Allows GET/HEAD/OPTIONS and backup status/health endpoints.
 */
export function maintenanceModeMiddleware(req, res, next) {
  if (!maintenanceActive) return next();
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return next();
  }
  if (req.path.startsWith('/api/v1/admin/backup')) {
    return next();
  }
  res.setHeader('Retry-After', '30');
  return next(
    new AppError('System is temporarily in maintenance mode for database restore. Please retry shortly.', {
      statusCode: 503,
      code: 'MAINTENANCE',
    })
  );
}
