import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRedisError, createThrottledWorkerErrorHandler, getRedisOptions } from '../src/queues/queueFactory.js';
import { checkRedisStatus } from '../src/modules/health/health.routes.js';

test('formatRedisError unwraps Node AggregateError with empty message and adds localhost hint', () => {
  const err1 = Object.assign(new Error(''), { code: 'ECONNREFUSED', address: '127.0.0.1', port: 6379 });
  const err2 = Object.assign(new Error(''), { code: 'ECONNREFUSED', address: '::1', port: 6379 });
  const agg = new AggregateError([err1, err2], '');

  const out = formatRedisError(agg, 'redis://localhost:6379');
  assert.match(out, /ECONNREFUSED 127\.0\.0\.1:6379/);
  assert.match(out, /ECONNREFUSED ::1:6379/);
  assert.match(out, /check that local Redis is running, or try 127\.0\.0\.1/);

  const leaked = formatRedisError(new Error('connect failed redis://default:supersecret@upstash.io:6379'));
  assert.ok(!leaked.includes('supersecret'), 'Credentials in error text must be redacted');
  assert.match(leaked, /redis:\/\/\*\*\*@upstash\.io:6379/);
});

test('createThrottledWorkerErrorHandler suppresses identical errors within 30s and reports repeat count after window', () => {
  let now = 1_000_000;
  const logs = [];
  const dbLogs = [];

  const handler = createThrottledWorkerErrorHandler({
    queueName: 'campaign-send',
    throttleMs: 30_000,
    logger: (msg) => logs.push(msg),
    onRecordError: (payload) => dbLogs.push(payload),
    nowFn: () => now,
  });

  const agg = new AggregateError(
    [Object.assign(new Error(''), { code: 'ECONNREFUSED', address: '127.0.0.1', port: 6379 })],
    ''
  );

  const r1 = handler(agg);
  assert.equal(r1.action, 'logged');
  assert.equal(logs.length, 1);
  assert.equal(dbLogs.length, 1);

  now += 5_000;
  const r2 = handler(agg);
  assert.equal(r2.action, 'suppressed');
  assert.equal(r2.suppressedCount, 1);

  now += 5_000;
  const r3 = handler(agg);
  assert.equal(r3.action, 'suppressed');
  assert.equal(r3.suppressedCount, 2);
  assert.equal(logs.length, 1);
  assert.equal(dbLogs.length, 1);

  now += 25_000; // 35s total elapsed > 30s
  const r4 = handler(agg);
  assert.equal(r4.action, 'logged');
  assert.equal(r4.suppressedCount, 2);
  assert.equal(logs.length, 2);
  assert.match(logs[1], /\(suppressed 2 repeats\)/);
});

test('createThrottledWorkerErrorHandler pauses worker on max requests limit exceeded', () => {
  let paused = false;
  const logs = [];
  const fakeWorker = {
    isPaused: () => paused,
    pause: () => {
      paused = true;
    },
    resume: () => {
      paused = false;
    },
  };

  const handler = createThrottledWorkerErrorHandler({
    queueName: 'pdf-generate',
    worker: fakeWorker,
    quotaPauseMs: 60_000,
    logger: (msg) => logs.push(msg),
    onRecordError: null,
  });

  const res = handler(new Error('ERR max requests limit exceeded. Limit: 500000, Usage: 500001'));
  assert.equal(res.action, 'paused');
  assert.equal(paused, true);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /pausing worker 60s/);

  const opts = getRedisOptions();
  assert.equal(opts.maxRetriesPerRequest, null);
  assert.equal(opts.retryStrategy(50), 30_000);
});

test('checkRedisStatus handles malformed REDIS_URL cleanly without throwing', async () => {
  const res = await checkRedisStatus('not-a-valid-redis-url');
  assert.deepEqual(res, { status: 'unreachable' });
});
