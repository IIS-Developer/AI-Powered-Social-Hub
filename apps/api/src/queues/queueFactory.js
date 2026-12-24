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

export function getRedisOptions(overrides = {}) {
  const isTls = String(env.redisUrl || '').startsWith('rediss://');
  return {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    keepAlive: 10_000,
    connectTimeout: 10_000,
    ...(isTls ? { tls: { rejectUnauthorized: false } } : {}),
    retryStrategy: (times) => Math.min(times * 500, 5_000),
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
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    });
    queue.on('error', () => {});
    queues.set(name, queue);
  }
  return queues.get(name);
}

export function createBullWorker(name, processor, opts = {}) {
  const connection = new Redis(env.redisUrl, getRedisOptions());
  connection.on('error', () => {});
  const worker = new Worker(name, processor, {
    connection,
    concurrency: opts.concurrency || 2,
    // Reduce idle Redis polling on Upstash/free-tier while keeping fast job pickup.
    drainDelay: opts.drainDelay ?? 30,
    stalledInterval: opts.stalledInterval ?? 120_000,
    ...opts,
  });
  let lastQuotaLogAt = 0;
  worker.on('error', (err) => {
    const msg = err?.message || String(err);
    if (msg.includes('max requests limit exceeded')) {
      const now = Date.now();
      if (now - lastQuotaLogAt > 60_000) {
        lastQuotaLogAt = now;
        console.error(`[BullMQ Worker Error] ${name}: ${msg} (pausing worker 60s to prevent log/retry storm)`);
      }
      if (!worker.isPaused()) {
        worker.pause();
        const t = setTimeout(() => {
          if (worker.isPaused()) worker.resume();
        }, 60_000);
        t.unref?.();
      }
      return;
    }
    console.error(`[BullMQ Worker Error] ${name}:`, msg);
    recordErrorLog({
      errorName: err?.name || 'BullMQWorkerError',
      errorType: 'worker',
      severity: 'error',
      message: msg,
      stackTrace: err?.stack || null,
      sourcePath: `worker:${name}`,
    }).catch(() => {});
  });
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
    const queue = getQueue(queueName);
    const job = await queue.add(jobName, payload, jobOpts);
    return {
      queued: true,
      mode: 'bullmq',
      queueName,
      bullJobId: String(job.id),
    };
  }

  if (jobOpts?.delay && Number(jobOpts.delay) > 0) {
    throw new AppError('Scheduled delivery requires Redis & the background worker queue to be running.', {
      statusCode: 503,
      code: 'QUEUE_UNAVAILABLE',
      details: { retryAfterSeconds: 10 },
    });
  }

  if (process.env.NODE_ENV === 'production') {
    throw new AppError('Background processing is unavailable right now. Your request was not started.', {
      statusCode: 503,
      code: 'QUEUE_UNAVAILABLE',
      details: { retryAfterSeconds: 10 },
    });
  }

  if (typeof fallbackRunner === 'function') {
    setImmediate(() => {
      fallbackRunner(payload).catch((err) => {
        console.error(`[QueueFallback:${queueName}]`, err?.message || err);
      });
    });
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
