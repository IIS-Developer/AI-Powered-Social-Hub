import crypto from 'node:crypto';
import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middlewares/error.middleware.js';
import { createRateLimiter } from './middlewares/rateLimit.middleware.js';
import { requestIdMiddleware } from './middlewares/requestId.middleware.js';
import { maintenanceModeMiddleware } from './middlewares/maintenance.middleware.js';
import { AppError } from './utils/appError.js';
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
  const allowedOrigins = new Set(
    env.corsOrigin
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean)
  );
  allowedOrigins.add('http://localhost:3000');
  allowedOrigins.add('http://127.0.0.1:3000');
  for (const vercelHost of [
    process.env.VERCEL_URL,
    process.env.VERCEL_BRANCH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ]) {
    if (vercelHost) {
      allowedOrigins.add(`https://${String(vercelHost).trim()}`);
    }
  }

  const baseDomain = String(process.env.APP_BASE_DOMAIN || '').trim().toLowerCase();
  const escapedBase = baseDomain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prodBaseRegex = baseDomain ? new RegExp(`^https:\\/\\/([a-z0-9-]+\\.)?${escapedBase}$`, 'i') : null;

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (allowedOrigins.has(origin)) return callback(null, true);
        if (/^http:\/\/[a-z0-9-]+\.localhost:3000$/i.test(origin)) {
          return callback(null, true);
        }
        if (env.nodeEnv !== 'production' && /^https?:\/\/([a-z0-9-]+\.)?(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
          return callback(null, true);
        }
        if (prodBaseRegex && prodBaseRegex.test(origin)) {
          return callback(null, true);
        }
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

  app.get('/api-docs.json', async (_req, res, next) => {
    try {
      const { swaggerSpec } = await loadSwaggerBundle();
      res.json(swaggerSpec);
    } catch (err) {
      next(err);
    }
  });
  app.use('/api-docs', async (req, res, next) => {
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

  // Internal loopback-only bridge so BullMQ worker processes can invoke live
  // Baileys sockets held in-memory by the API server process.
  app.post('/internal/whatsapp/:action', async (req, res) => {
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
  app.use('/api/v1', apiGeneralLimiter, (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  }, v1Routes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();
export default app;