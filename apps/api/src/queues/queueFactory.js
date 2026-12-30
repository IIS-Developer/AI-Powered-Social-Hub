import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { env } from '../config/env.js';
import { AppError } from '../utils/appError.js';
import { recordErrorLog } from '../services/errorLog.service.js';

export const QUEUE_NAMES = Object.freeze({
  CAMPAIGN_SEND: 'campaign-send',
  PDF_GENERATE: 'pdf-generate',
  PDF_DELIVER: 'pdf-deliver',
});

let sharedConnection = null;
const queues = new Map();
let redisHealthCache = { checkedAt: 0, ok: false };

function redactRedisText(text) {
  return String(text || '')
    .replace(/(rediss?:\/\/)[^@\s/]+@/gi, '$1***@')
    .replace(/\b(password|secret|token|api_?key)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]');
}

/**
 * Unwraps Node `AggregateError` (e.g. dual-stack localhost IPv6/IPv4 ECONNREFUSED)
 * and formats Redis/BullMQ errors safely without leaking credentials.
 */
export function formatRedisError(err, redisUrl = env.redisUrl) {
  if (!err) return 'Unknown Redis error';
  let formatted = '';
  if ((err instanceof AggregateError || Array.isArray(err?.errors)) && Array.isArray(err.errors) && err.errors.length > 0) {
    const parts = err.errors
      .map((inner) => {
        if (!inner) return '';
        const code = inner.code || inner.name || '';
        const addr = inner.address ? `${inner.address}${inner.port ? `:${inner.port}` : ''}` : '';
        const msg = inner.message && inner.message !== code ? inner.message : '';
        return [code, addr, !code || !addr ? msg : ''].filter(Boolean).join(' ').trim();
      })
      .filter(Boolean);
    formatted = parts.length > 0 ? parts.join(', ') : err.message || 'AggregateError';
  } else {
    formatted = err?.message || err?.code || String(err);
  }

  if (/ECONNREFUSED/i.test(formatted) && (/localhost/i.test(String(redisUrl || '')) || /127\.0\.0\.1|::1/.test(formatted))) {
    formatted = `${formatted} (check that local Redis is running, or try 127.0.0.1)`;
  }

  return redactRedisText(formatted);
}

export function createThrottledWorkerErrorHandler({
  queueName,
  worker = null,
  throttleMs = 30_000,
  quotaPauseMs = 60_000,
  logger = console.error,
  onRecordError = recordErrorLog,
  nowFn = Date.now,
} = {}) {
  const seen = new Map();
  let lastQuotaLogAt = 0;

  return (err) => {
    const msg = formatRedisError(err);
    const lower = msg.toLowerCase();
    const now = nowFn();

    if (lower.includes('max requests limit exceeded')) {
      if (now - lastQuotaLogAt >= quotaPauseMs) {
        lastQuotaLogAt = now;
        logger(`[BullMQ Worker Error] ${queueName}: ${msg} (pausing worker 60s to prevent log/retry storm)`);
      }
      if (worker && !worker.isPaused()) {
        worker.pause();
        const t = setTimeout(() => {
          if (worker.isPaused()) worker.resume();
        }, quotaPauseMs);
        t.unref?.();
      }
      return { action: 'paused', message: msg };
    }

    const sig = msg.slice(0, 140);
    const entry = seen.get(sig);
    if (entry && now - entry.lastLoggedAt < throttleMs) {
      entry.suppressedCount += 1;
      return { action: 'suppressed', suppressedCount: entry.suppressedCount, message: msg };
    }

    const suppressed = entry?.suppressedCount || 0;
    seen.set(sig, { lastLoggedAt: now, suppressedCount: 0 });
    const suffix = suppressed > 0 ? ` (suppressed ${suppressed} repeats)` : '';
    logger(`[BullMQ Worker Error] ${queueName}: ${msg}${suffix}`);

    if (typeof onRecordError === 'function') {
      Promise.resolve(
        onRecordError({
          errorName: err?.name || 'BullMQWorkerError',
          errorType: 'worker',
          severity: 'error',
          message: `${msg}${suffix}`,
          stackTrace: err?.stack || null,
          sourcePath: `worker:${queueName}`,
        })
      ).catch(() => {});
    }
    return { action: 'logged', suppressedCount: suppressed, message: msg };
  };
}

export function getRedisOptions(overrides = {}) {
  const isTls = String(env.redisUrl || '').startsWith('rediss://');
  return {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    keepAlive: 10_000,
    connectTimeout: 10_000,
    ...(isTls ? { tls: { rejectUnauthorized: false } } : {}),
    retryStrategy: (times) => Math.min(times * 1000, 30_000),
    ...overrides,
  };
}

export function getBullConnection() {
  if (!sharedConnection) {
    sharedConnection = new Redis(env.redisUrl, getRedisOptions({ lazyConnect: true }));
    sharedConnection.on('error', () => {});
  }
  return sharedConnection;
}

export async function isRedisReachable() {
  if (process.env.NODE_ENV === 'test') return false;
  if (process.env.VERCEL && process.env.ENABLE_VERCEL_BULLMQ !== 'true') return false;
  if (process.env.VERCEL && !process.env.REDIS_URL) return false;
  const now = Date.now();
  if (now - redisHealthCache.checkedAt < 10_000) {
    return redisHealthCache.ok;
  }
  const probe = new Redis(
    env.redisUrl,
    getRedisOptions({
      maxRetriesPerRequest: 0,
      connectTimeout: 1500,
      lazyConnect: true,
      retryStrategy: () => null,
    })
  );
  probe.on('error', () => {});
  try {
    await probe.connect();
    const pong = await probe.ping();
    const ok = pong === 'PONG';
    redisHealthCache = { checkedAt: now, ok };
    return ok;
  } catch {
    redisHealthCache = { checkedAt: now, ok: false };
    return false;
  } finally {
    probe.disconnect();
  }
}

export function getQueue(name) {
  if (!queues.has(name)) {
    const queue = new Queue(name, {
      connection: getBullConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { age: 3600, count: 25 },
        removeOnFail: { age: 86400, count: 50 },
      },
    });
    queue.on('error', () => {});
    queues.set(name, queue);
  }
  return queues.get(name);
}

export function createBullWorker(name, processor, opts = {}) {
  const connection = new Redis(env.redisUrl, getRedisOptions());
  const worker = new Worker(name, processor, {
    connection,
    concurrency: opts.concurrency || 1,
    // Reduce idle Redis polling on Upstash/free-tier while keeping fast job pickup.
    drainDelay: opts.drainDelay ?? 30,
    stalledInterval: opts.stalledInterval ?? 300_000,
    lockDuration: opts.lockDuration ?? 60_000,
    lockRenewTime: opts.lockRenewTime ?? 30_000,
    ...opts,
  });
  const handleWorkerError = createThrottledWorkerErrorHandler({
    queueName: name,
    worker,
  });
  connection.on('error', handleWorkerError);
  worker.on('error', handleWorkerError);
  return worker;
}

/**
 * Enqueue onto BullMQ when Redis is reachable; otherwise run asynchronously
 * in-process via setImmediate so HTTP endpoints always return 202 immediately
 * and never block on large loops.
 */
export async function enqueueJob({ queueName, jobName, payload, fallbackRunner, jobOpts = {} }) {
  const redisOk = await isRedisReachable();
  if (redisOk) {
    try {
      const queue = getQueue(queueName);
      const job = await queue.add(jobName, payload, jobOpts);
      return {
        queued: true,
        mode: 'bullmq',
        queueName,
        bullJobId: String(job.id),
      };
    } catch (err) {
      if (!process.env.VERCEL) throw err;
      console.warn(`[QueueFallback:${queueName}] Redis enqueue failed, falling back:`, err?.message || err);
    }
  }

  if (jobOpts?.delay && Number(jobOpts.delay) > 0) {
    if (process.env.VERCEL) {
      return {
        queued: true,
        mode: 'postgres_scheduled',
        queueName,
        bullJobId: null,
      };
    }
    throw new AppError('Scheduled delivery requires Redis & the background worker queue to be running.', {
      statusCode: 503,
      code: 'QUEUE_UNAVAILABLE',
      details: { retryAfterSeconds: 10 },
    });
  }

  if (process.env.NODE_ENV === 'production' && !process.env.VERCEL) {
    throw new AppError('Background processing is unavailable right now. Your request was not started.', {
      statusCode: 503,
      code: 'QUEUE_UNAVAILABLE',
      details: { retryAfterSeconds: 10 },
    });
  }

  if (typeof fallbackRunner === 'function') {
    if (process.env.VERCEL) {
      const runPromise = Promise.resolve()
        .then(() => fallbackRunner(payload))
        .catch((err) => {
          console.error(`[QueueFallback:${queueName}]`, err?.message || err);
        });
      const reqCtx = globalThis[Symbol.for('@vercel/request-context')]?.get?.();
      if (typeof reqCtx?.waitUntil === 'function') {
        reqCtx.waitUntil(runPromise);
      } else {
        await runPromise;
      }
    } else {
      setImmediate(() => {
        fallbackRunner(payload).catch((err) => {
          console.error(`[QueueFallback:${queueName}]`, err?.message || err);
        });
      });
    }
  }

  return {
    queued: true,
    mode: 'in_process_async',
    queueName,
    bullJobId: null,
  };
}

export async function removeDelayedJob(queueName, bullJobId) {
  if (!bullJobId) return false;
  try {
    const redisOk = await isRedisReachable();
    if (!redisOk) return false;
    const job = await getQueue(queueName).getJob(String(bullJobId));
    if (job) {
      await job.remove();
      return true;
    }
  } catch {
    // ignore if already executed or missing
  }
  return false;
}

export async function closeAllQueues() {
  for (const queue of queues.values()) {
    await queue.close().catch(() => {});
  }
  queues.clear();
  if (sharedConnection) {
    await sharedConnection.quit().catch(() => {});
    sharedConnection = null;
  }
}
