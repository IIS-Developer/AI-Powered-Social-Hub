import { getBullConnection, isRedisReachable } from '../queues/queueFactory.js';
import { AppError } from '../utils/appError.js';

const KEY_RE = /^[\w-]{8,64}$/;

let customRedisClient = null;

export function setIdempotencyRedisClient(client) {
  customRedisClient = client || null;
}

async function resolveRedis() {
  if (customRedisClient) {
    return customRedisClient;
  }
  const reachable = await isRedisReachable().catch(() => false);
  if (!reachable) return null;
  return getBullConnection();
}

/**
 * Server-side Redis idempotency middleware.
 * Validates Idempotency-Key (/^[\w-]{8,64}$/).
 * - First request: stores in_progress sentinel with NX EX ttl, then caches final JSON response (<500).
 * - Concurrent duplicate while in_progress: 409 REQUEST_IN_PROGRESS.
 * - Completed repeat: returns stored status + body with header Idempotent-Replay: true.
 * - Redis down / unavailable: skips check cleanly so requests never block.
 */
export function idempotency({ ttl = 86400 } = {}) {
  return async (req, res, next) => {
    const rawKey = req.headers?.['idempotency-key'];
    if (rawKey === undefined || rawKey === null || String(rawKey).trim() === '') {
      return next();
    }

    const key = String(rawKey).trim();
    if (!KEY_RE.test(key)) {
      return next(
        new AppError('Invalid Idempotency-Key header. Must be 8-64 alphanumeric, underscore, or hyphen characters.', {
          statusCode: 400,
          code: 'VALIDATION_ERROR',
        })
      );
    }

    let redis;
    try {
      redis = await resolveRedis();
    } catch {
      redis = null;
    }
    if (!redis) {
      return next();
    }

    const tenantId = req.tenantId ?? req.auth?.clientId ?? 'platform';
    const userId = req.auth?.userId ?? 'anon';
    const routeKey = `${req.baseUrl || ''}${req.path || ''}`;
    const redisKey = `idem:${tenantId}:${userId}:${routeKey}:${key}`;

    try {
      const acquired = await redis.set(redisKey, JSON.stringify({ state: 'in_progress' }), 'EX', ttl, 'NX');
      if (acquired !== 'OK') {
        const existingRaw = await redis.get(redisKey);
        if (existingRaw) {
          const existing = JSON.parse(existingRaw);
          if (existing.state === 'in_progress') {
            return next(
              new AppError('A request with this Idempotency-Key is already in progress.', {
                statusCode: 409,
                code: 'REQUEST_IN_PROGRESS',
              })
            );
          }
          if (existing.state === 'done') {
            res.setHeader('Idempotent-Replay', 'true');
            return res.status(existing.statusCode || 200).json(existing.body);
          }
        }
      }
    } catch {
      // Redis failure mid-check: fail open so we never block user requests
      return next();
    }

    const origJson = res.json.bind(res);
    let finalized = false;

    res.json = (body) => {
      if (!finalized) {
        finalized = true;
        const statusCode = res.statusCode || 200;
        if (statusCode >= 200 && statusCode < 400) {
          redis
            .set(redisKey, JSON.stringify({ state: 'done', statusCode, body }), 'EX', ttl)
            .catch(() => {});
        } else {
          redis.del(redisKey).catch(() => {});
        }
      }
      return origJson(body);
    };

    res.on('close', () => {
      if (!finalized && !res.writableEnded) {
        finalized = true;
        redis.del(redisKey).catch(() => {});
      }
    });

    return next();
  };
}
