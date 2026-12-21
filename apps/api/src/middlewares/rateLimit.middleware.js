import { env } from '../config/env.js';

/**
 * Lightweight in-memory sliding-window rate limiter for Express routes.
 * Disabled in `test` mode by default unless `bypassInTest: false`.
 */
export function createRateLimiter({
  windowMs = 60_000,
  max = 120,
  message = 'Too many requests. Please try again shortly.',
  keyGenerator = null,
  bypassInTest = true,
} = {}) {
  const hits = new Map();

  // Periodically prune expired entries so memory stays bounded
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits.entries()) {
      if (now >= entry.resetAt) hits.delete(key);
    }
  }, Math.max(30_000, windowMs));
  if (typeof timer.unref === 'function') timer.unref();

  return (req, res, next) => {
    if (bypassInTest && env.nodeEnv === 'test') return next();
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const customPart = typeof keyGenerator === 'function' ? keyGenerator(req) : null;
    const key = customPart ? `${req.baseUrl || ''}${req.path || ''}:${customPart}` : `${req.baseUrl || ''}${req.path || ''}:${ip}`;
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;

    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - entry.count)));

    if (entry.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message,
          details: { retryAfterSeconds: retryAfterSec },
        },
        requestId: res.locals?.requestId ?? req.requestId ?? null,
      });
    }
    return next();
  };
}
