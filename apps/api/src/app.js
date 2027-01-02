import crypto from 'node:crypto';
import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { z } from 'zod';
import { env, isAllowedCorsOrigin } from './config/env.js';
import { authenticate } from './middlewares/auth.middleware.js';
import { errorHandler, notFoundHandler } from './middlewares/error.middleware.js';
import { requireRole } from './middlewares/permission.middleware.js';
import { createRateLimiter } from './middlewares/rateLimit.middleware.js';
import { requestIdMiddleware } from './middlewares/requestId.middleware.js';
import { maintenanceModeMiddleware } from './middlewares/maintenance.middleware.js';
import { validate } from './middlewares/validate.middleware.js';
import { AppError } from './utils/appError.js';
import { invalidateAdminChartsCache, invalidateClientChartsCache } from './services/chartCache.service.js';
import v1Routes from './routes/v1.routes.js';
import { getInternalBridgeToken, whatsappProvider } from './modules/whatsapp/whatsappProvider.adapter.js';

export function createApp() {
  const app = express();

  // Trust the first proxy hop so req.ip reflects the real client IP
  // (X-Forwarded-For) instead of the reverse proxy / load balancer address.
  app.set('trust proxy', 1);

  app.use(requestIdMiddleware);
  app.use(maintenanceModeMiddleware);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'", 'https://unpkg.com'],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://unpkg.com'],
          imgSrc: ["'self'", 'data:', 'https://validator.swagger.io'],
          connectSrc: ["'self'", 'https://unpkg.com'],
        },
      },
    })
  );
  app.use(
    cors({
      origin(origin, callback) {
        if (isAllowedCorsOrigin(origin)) return callback(null, true);
        return callback(new AppError('Origin not allowed by CORS policy.', { statusCode: 403, code: 'CORS_FORBIDDEN' }));
      },
      credentials: true,
      maxAge: 600,
      allowedHeaders: ['Authorization', 'Content-Type', 'x-client-id', 'x-auth-portal', 'Idempotency-Key', 'x-send-verify-token'],
      exposedHeaders: ['X-Request-Id', 'Retry-After', 'Idempotent-Replay'],
    })
  );
  app.use(compression({ threshold: 1024 }));
  app.use('/internal/whatsapp', express.json({ limit: '25mb' }));
  app.use('/api/v1/client-errors', express.json({ limit: '4kb' }));
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));

  if (env.nodeEnv !== 'test') {
    app.use(morgan('dev'));
  }

  app.get('/', (_req, res) => {
    res.json({
      success: true,
      service: '@social-hub/api',
      status: 'ok',
      health: '/api/v1/health',
      docs: '/api-docs',
    });
  });

  let cachedSwaggerSetup = null;
  async function loadSwaggerBundle() {
    if (!cachedSwaggerSetup) {
      const [{ default: swaggerUi }, { swaggerSpec }] = await Promise.all([
        import('swagger-ui-express'),
        import('./config/swagger.js'),
      ]);
      const setupMiddleware = swaggerUi.setup(swaggerSpec, {
        customCssUrl: 'https://unpkg.com/swagger-ui-dist@5/swagger-ui.css',
        customJs: [
          'https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js',
          'https://unpkg.com/swagger-ui-dist@5/swagger-ui-standalone-preset.js',
        ],
      });
      cachedSwaggerSetup = { swaggerSpec, serve: swaggerUi.serve, setupMiddleware };
    }
    return cachedSwaggerSetup;
  }

  const swaggerGuard = (req, res, next) => {
    const mode = String(process.env.SWAGGER_ACCESS || env.swaggerAccess || 'public').trim().toLowerCase();
    if (mode === 'off') {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'API documentation is disabled.' } });
    }
    if (mode === 'protected') {
      return authenticate(req, res, (authErr) => {
        if (authErr) return next(authErr);
        return requireRole('super_admin')(req, res, next);
      });
    }
    return next();
  };

  app.get('/api-docs.json', swaggerGuard, async (_req, res, next) => {
    try {
      const { swaggerSpec } = await loadSwaggerBundle();
      res.json(swaggerSpec);
    } catch (err) {
      next(err);
    }
  });
  app.use('/api-docs', swaggerGuard, async (req, res, next) => {
    try {
      const { serve, setupMiddleware } = await loadSwaggerBundle();
      const idx = req.url === '/' || req.url === '' ? 0 : -1;
      const runServe = (i) => {
        if (i >= serve.length) return setupMiddleware(req, res, next);
        return serve[i](req, res, (err) => (err ? next(err) : runServe(i + 1)));
      };
      if (idx === 0 || req.path.endsWith('.css') || req.path.endsWith('.js') || req.path.endsWith('.png') || req.path.endsWith('.html')) {
        return runServe(0);
      }
      return setupMiddleware(req, res, next);
    } catch (err) {
      return next(err);
    }
  });

  const internalActionParamsSchema = z.object({
    action: z.enum(['live-status', 'send-text', 'send-document', 'send-media']),
  });
  const internalWhatsappSchema = z.object({
    account: z.record(z.any()).optional(),
    toMobile: z.string().min(7).max(20).optional(),
    text: z.string().max(8192).optional(),
    filename: z.string().max(255).optional(),
    relativePath: z.string().max(500).optional(),
    pdfBase64: z.string().optional(),
    mediaType: z.string().max(32).optional(),
    mediaBase64: z.string().optional(),
    mediaMime: z.string().max(120).optional(),
    caption: z.string().max(4096).optional(),
  }).passthrough();

  // Internal loopback-only bridge so BullMQ worker processes can invoke live
  // Baileys sockets held in-memory by the API server process.
  app.post('/internal/whatsapp/:action', (req, res, next) => {
    const ip = String(req.socket?.remoteAddress || '');
    const isLoopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
    if (!isLoopback) {
      return res.status(403).json({ ok: false, error: 'Forbidden' });
    }
    const provided = String(req.headers['x-internal-wa-token'] || '');
    const expected = getInternalBridgeToken();
    if (
      provided.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected))
    ) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    return next();
  }, validate({ params: internalActionParamsSchema, body: internalWhatsappSchema }), async (req, res) => {
    const { action } = req.params;
    const { account, toMobile, text, filename, relativePath, pdfBase64 } = req.body || {};
    try {
      if (action === 'live-status') {
        const liveStatus = await whatsappProvider.getAccountLiveStatus(account || {});
        return res.json({ ok: true, liveStatus });
      }
      if (action === 'send-text') {
        const result = await whatsappProvider.sendText({ account, toMobile, text });
        return res.json(result);
      }
      if (action === 'send-document') {
        const pdfBuffer = pdfBase64 ? Buffer.from(pdfBase64, 'base64') : null;
        const result = await whatsappProvider.sendDocument({ account, toMobile, filename, relativePath, pdfBuffer });
        return res.json(result);
      }
      if (action === 'send-media') {
        const { mediaType, mediaBase64, mediaMime, caption } = req.body || {};
        const mediaBuffer = mediaBase64 ? Buffer.from(mediaBase64, 'base64') : null;
        const result = await whatsappProvider.sendMedia({ account, toMobile, mediaType, mediaBuffer, mediaMime, caption });
        return res.json(result);
      }
      return res.status(404).json({ ok: false, error: 'Unknown internal action' });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || 'Bridge execution failed' });
    }
  });

  const authLoginLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 25,
    message: 'Too many sign-in attempts. Please wait a few minutes and try again.',
  });
  const apiGeneralLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 600,
    message: 'Rate limit exceeded. Please slow down requests.',
  });

  app.use('/api/v1/auth/login', authLoginLimiter);
  app.use('/api/v1', apiGeneralLimiter, (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      res.on('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          const cid = req.tenantId ?? req.auth?.clientId ?? null;
          if (cid) {
            invalidateClientChartsCache(cid);
          } else {
            invalidateAdminChartsCache();
          }
        }
      });
    }
    next();
  }, v1Routes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();
export default app;