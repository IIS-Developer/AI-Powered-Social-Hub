import { Router } from 'express';
import { z } from 'zod';
import { USER_ROLES } from '@social-hub/shared';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { requireRole } from '../../middlewares/permission.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { AppError } from '../../utils/appError.js';

const router = Router();
const simTypeParamsSchema = z.object({
  type: z.string().trim().min(1).max(40),
});

/**
 * Dev-only error simulator for demo & testing.
 * Returns 404 in production.
 */
router.get('/simulate/:type', validate({ params: simTypeParamsSchema }), (req, res, next) => {
  if (process.env.NODE_ENV === 'production') {
    return next(new AppError('Endpoint not found.', { statusCode: 404, code: 'NOT_FOUND' }));
  }
  return authenticate(req, res, (authErr) => {
    if (authErr) return next(authErr);
    return requireRole(USER_ROLES.SUPER_ADMIN)(req, res, async (roleErr) => {
      if (roleErr) return next(roleErr);
      try {
        const simType = String(req.params.type || '').toLowerCase();
        switch (simType) {
          case '500':
            throw new Error('Simulated unexpected 500 error');
          case '503':
            throw new AppError('Simulated service unavailable.', {
              statusCode: 503,
              code: 'DATABASE_UNAVAILABLE',
              details: { retryAfterSeconds: 5 },
            });
          case '429':
            throw new AppError('Simulated rate limit exceeded.', {
              statusCode: 429,
              code: 'RATE_LIMIT_EXCEEDED',
              details: { retryAfterSeconds: 10 },
            });
          case 'timeout': {
            const waitMs = 35_000;
            await new Promise((resolve) => setTimeout(resolve, waitMs));
            return res.json({ success: true, message: 'Delayed response completed.' });
          }
          case 'invalid-json':
            res.setHeader('Content-Type', 'application/json');
            return res.status(200).send('{invalid-json');
          case 'db-timeout': {
            const err = new Error('canceling statement due to statement timeout');
            err.code = '57014';
            throw err;
          }
          case 'whatsapp-disconnect':
            throw new AppError('Your WhatsApp number is not linked yet.', {
              statusCode: 409,
              code: 'WHATSAPP_NOT_CONNECTED',
            });
          default:
            throw new AppError(`Unknown simulation type: ${simType}`, {
              statusCode: 400,
              code: 'BAD_REQUEST',
            });
        }
      } catch (err) {
        return next(err);
      }
    });
  });
});

export default router;
