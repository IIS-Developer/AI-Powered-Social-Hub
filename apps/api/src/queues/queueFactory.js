import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { env } from '../config/env.js';
import { AppError } from '../utils/appError.js';

export const QUEUE_NAMES = Object.freeze({
  CAMPAIGN_SEND: 'campaign-send',
  PDF_GENERATE: 'pdf-generate',
  PDF_DELIVER: 'pdf-deliver',
});

let sharedConnection = null;
const queues = new Map();
let redisHealthCache = { checkedAt: 0, ok: false };

export function getBullConnection() {
  if (!sharedConnection) {
    sharedConnection = new Redis(env.redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      lazyConnect: true,
      retryStrategy: (times) => (times > 3 ? null : Math.min(times * 500, 2000)),
    });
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
  const probe = new Redis(env.redisUrl, {
    maxRetriesPerRequest: 0,
    connectTimeout: 800,
    lazyConnect: true,
    retryStrategy: () => null,
  });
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
  const worker = new Worker(name, processor, {
    connection: getBullConnection(),
    concurrency: opts.concurrency || 2,
    ...opts,
  });
  return worker;
}

/**
 * Enqueue onto BullMQ when Redis is reachable; otherwise run asynchronously
 * in-process via setImmediate so HTTP endpoints always return 202 immediately
 * and never block on large loops.
 */
export async function enqueueJob({ queueName, jobName, payload, fallbackRunner }) {
  const redisOk = await isRedisReachable();
  if (redisOk) {
    const queue = getQueue(queueName);
    const job = await queue.add(jobName, payload);
    return {
      queued: true,
      mode: 'bullmq',
      queueName,
      bullJobId: String(job.id),
    };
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
