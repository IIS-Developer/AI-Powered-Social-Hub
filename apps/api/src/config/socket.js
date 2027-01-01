import { Server } from 'socket.io';
import Redis from 'ioredis';
import { env, isAllowedCorsOrigin } from './env.js';
import { query } from './db.js';
import { parseCookies, verifyAccessToken } from '../utils/jwt.js';
import { positiveIdSchema } from '@social-hub/shared';
import { validateSocketPayload } from '../middlewares/validate.middleware.js';

let ioInstance = null;
let redisSub = null;
let redisPub = null;
const SOCKET_BRIDGE_CHANNEL = 'socialhub:socket:emit';

function extractSocketToken(socket) {
  const authToken = socket.handshake.auth?.token;
  if (authToken && typeof authToken === 'string') return authToken.trim();

  const header = socket.handshake.headers?.authorization;
  if (header && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }

  const cookies = parseCookies(socket.handshake.headers?.cookie || '');
  return cookies.sh_client_access_token || cookies.sh_admin_access_token || cookies.sh_access_token || null;
}

export function initSocketServer(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (isAllowedCorsOrigin(origin)) return callback(null, true);
        return callback(new Error('Origin not allowed by CORS policy.'));
      },
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const token = extractSocketToken(socket);
      if (!token) {
        const err = new Error('Authentication required');
        err.data = { code: 'UNAUTHENTICATED' };
        return next(err);
      }
      const decoded = verifyAccessToken(token);

      // The JWT alone is not enough — the device session must still be live,
      // otherwise a logged-out/revoked session keeps receiving tenant events
      // until the 15-minute access token expires.
      if (decoded.sessionId) {
        const sess = await query(
          `SELECT is_active, revoked_at FROM user_devices WHERE id = $1 AND actor_type = $2 AND actor_id = $3`,
          [Number(decoded.sessionId), decoded.actorType, Number(decoded.sub)]
        );
        const row = sess.rows[0];
        if (!row || !row.is_active || row.revoked_at) {
          const err = new Error('Session has ended');
          err.data = { code: 'SESSION_REVOKED' };
          return next(err);
        }
      }

      socket.data.auth = {
        userId: Number(decoded.sub),
        role: decoded.role,
        actorType: decoded.actorType,
        clientId: decoded.clientId ? Number(decoded.clientId) : null,
        sessionId: decoded.sessionId ? Number(decoded.sessionId) : null,
      };
      return next();
    } catch (err) {
      const isExpired = err?.name === 'TokenExpiredError';
      const safeErr = new Error(isExpired ? 'Token expired' : 'Invalid or expired token');
      safeErr.data = { code: isExpired ? 'TOKEN_EXPIRED' : 'UNAUTHENTICATED' };
      return next(safeErr);
    }
  });

  io.on('connection', (socket) => {
    try {
      const { role, clientId, actorType, userId } = socket.data.auth || {};
      if (actorType && userId) {
        socket.join(`user:${actorType}:${userId}`);
      }
      if (role === 'super_admin') {
        socket.join('admin');
        const requestedClientId = Number(
          socket.handshake.auth?.clientId || socket.handshake.headers?.['x-client-id'] || 0
        );
        if (requestedClientId > 0) {
          socket.join(`client:${requestedClientId}`);
        }
        socket.on('join:client', (targetId) => {
          try {
            const checked = validateSocketPayload(positiveIdSchema, targetId);
            if (checked.ok) socket.join(`client:${checked.data}`);
          } catch {
            // ignore malformed room join
          }
        });
      } else if (clientId) {
        socket.join(`client:${clientId}`);
      }
    } catch {
      // keep socket handler resilient
    }
  });

  // Optional Redis pub/sub bridge so background worker processes can push socket events
  const skipRedisBridge = Boolean(process.env.VERCEL && process.env.ENABLE_VERCEL_BULLMQ !== 'true');
  const isTlsRedis = String(env.redisUrl || '').startsWith('rediss://');
  if (!skipRedisBridge) {
    try {
      redisSub = new Redis(env.redisUrl, {
        maxRetriesPerRequest: 1,
        lazyConnect: true,
        ...(isTlsRedis ? { tls: { rejectUnauthorized: false } } : {}),
        retryStrategy: () => null,
      });
      redisSub.on('error', () => {});
      redisSub
        .connect()
        .then(() => redisSub.subscribe(SOCKET_BRIDGE_CHANNEL))
        .then(() => {
          redisSub.on('message', (_channel, raw) => {
            try {
              const { clientId, event, payload } = JSON.parse(raw);
              if (event) {
                if (clientId) {
                  io.to(`client:${Number(clientId)}`).to('admin').emit(event, payload);
                } else {
                  io.to('admin').emit(event, payload);
                }
              }
            } catch {
              // ignore malformed bridge message
            }
          });
        })
        .catch(() => {
          redisSub?.disconnect();
          redisSub = null;
        });
    } catch {
      redisSub = null;
    }
  }

  ioInstance = io;
  return io;
}

export function getIo() {
  return ioInstance;
}

export async function emitToClient(clientId, event, payload) {
  if (!event) return;
  if (ioInstance) {
    if (clientId) {
      ioInstance.to(`client:${Number(clientId)}`).to('admin').emit(event, payload);
    } else {
      ioInstance.to('admin').emit(event, payload);
    }
    return;
  }

  // Called from worker process (no ioInstance): publish over Redis bridge if available
  if (process.env.VERCEL && !process.env.REDIS_URL) return;
  try {
    if (!redisPub) {
      const isTlsRedis = String(env.redisUrl || '').startsWith('rediss://');
      redisPub = new Redis(env.redisUrl, {
        maxRetriesPerRequest: 1,
        lazyConnect: true,
        ...(isTlsRedis ? { tls: { rejectUnauthorized: false } } : {}),
        retryStrategy: () => null,
      });
      redisPub.on('error', () => {});
      await redisPub.connect();
    }
    await redisPub.publish(
      SOCKET_BRIDGE_CHANNEL,
      JSON.stringify({ clientId: clientId ? Number(clientId) : null, event, payload })
    );
  } catch {
    // Non-fatal if Redis is unavailable
  }
}

export async function closeSocketServer() {
  try {
    if (redisSub) await redisSub.quit();
  } catch {}
  try {
    if (redisPub) await redisPub.quit();
  } catch {}
  if (ioInstance) {
    ioInstance.close();
    ioInstance = null;
  }
}
