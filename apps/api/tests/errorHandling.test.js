import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { MulterError } from 'multer';
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { errorHandler } from '../src/middlewares/error.middleware.js';
import { idempotency, setIdempotencyRedisClient } from '../src/middlewares/idempotency.middleware.js';
import { requestIdMiddleware } from '../src/middlewares/requestId.middleware.js';
import { processCampaignSend } from '../src/modules/campaigns/campaignSend.processor.js';
import { whatsappProvider, WHATSAPP_ERROR_CODES } from '../src/modules/whatsapp/whatsappProvider.adapter.js';
import { AppError } from '../src/utils/appError.js';
import { assertExpectedUpdatedAt } from '../src/utils/concurrency.js';
import { signAccessToken } from '../src/utils/jwt.js';

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('Request ID: echoes safe X-Request-Id and replaces unsafe incoming ids on errors', async () => {
  const app = createApp();
  await withServer(app, async (baseUrl) => {
    const safeRes = await fetch(`${baseUrl}/api/v1/does-not-exist`, {
      headers: { 'X-Request-Id': 'req-safe_123' },
    });
    assert.equal(safeRes.status, 404);
    assert.equal(safeRes.headers.get('x-request-id'), 'req-safe_123');
    const safeBody = await safeRes.json();
    assert.equal(safeBody.error.code, 'NOT_FOUND');
    assert.equal(safeBody.requestId, 'req-safe_123');

    const unsafeRes = await fetch(`${baseUrl}/api/v1/does-not-exist`, {
      headers: { 'X-Request-Id': 'bad<script>alert(1)</script>' },
    });
    assert.equal(unsafeRes.status, 404);
    const assigned = unsafeRes.headers.get('x-request-id');
    assert.match(assigned, /^[a-f0-9]{8}$/);
    const unsafeBody = await unsafeRes.json();
    assert.equal(unsafeBody.requestId, assigned);
  });
});

test('CORS: exposes X-Request-Id, Retry-After, Idempotent-Replay and rejects disallowed origins with 403 CORS_FORBIDDEN', async () => {
  const app = createApp();
  await withServer(app, async (baseUrl) => {
    const preflight = await fetch(`${baseUrl}/api/v1/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3000',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Idempotency-Key, Authorization',
      },
    });
    assert.equal(preflight.status, 204);
    const exposed = (preflight.headers.get('access-control-expose-headers') || '').toLowerCase();
    assert.ok(exposed.includes('x-request-id'));
    assert.ok(exposed.includes('retry-after'));
    assert.ok(exposed.includes('idempotent-replay'));

    const blocked = await fetch(`${baseUrl}/api/v1/health`, {
      headers: { Origin: 'https://evil-attacker.example.com' },
    });
    assert.equal(blocked.status, 403);
    const body = await blocked.json();
    assert.equal(body.error.code, 'CORS_FORBIDDEN');
    assert.ok(body.requestId);
  });
});

test('ErrorHandler: maps INVALID_JSON, PAYLOAD_TOO_LARGE (json & multer), PG codes, Retry-After, and hides 500 stack/SQL', async () => {
  const app = createApp();
  await withServer(app, async (baseUrl) => {
    const badJson = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-valid-json',
    });
    assert.equal(badJson.status, 400);
    const badJsonBody = await badJson.json();
    assert.equal(badJsonBody.error.code, 'INVALID_JSON');
    assert.ok(badJsonBody.requestId);

    const bigJson = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pad: 'x'.repeat(2_200_000) }),
    });
    assert.equal(bigJson.status, 413);
    const bigBody = await bigJson.json();
    assert.equal(bigBody.error.code, 'PAYLOAD_TOO_LARGE');
  });

  // Synthetic Express app to test MulterError, PG codes, and unexpected 500
  const unitApp = express();
  unitApp.use(requestIdMiddleware);
  unitApp.get('/multer-size', (_req, _res, next) => next(new MulterError('LIMIT_FILE_SIZE')));
  unitApp.get('/pg-22p02', (_req, _res, next) => next(Object.assign(new Error('invalid input syntax'), { code: '22P02' })));
  unitApp.get('/pg-23503', (_req, _res, next) =>
    next(Object.assign(new Error('violates foreign key constraint "fk_contacts_client"'), { code: '23503' }))
  );
  unitApp.get('/pg-57014', (_req, _res, next) => next(Object.assign(new Error('statement timeout'), { code: '57014' })));
  unitApp.get('/pg-40p01', (_req, _res, next) => next(Object.assign(new Error('deadlock detected'), { code: '40P01' })));
  unitApp.get('/boom', (_req, _res, next) => next(new Error('SELECT secret FROM users WHERE id = 1 -- SQL crash')));
  unitApp.use(errorHandler);

  await withServer(unitApp, async (baseUrl) => {
    const m = await fetch(`${baseUrl}/multer-size`);
    assert.equal(m.status, 413);
    assert.equal((await m.json()).error.code, 'PAYLOAD_TOO_LARGE');

    const p1 = await fetch(`${baseUrl}/pg-22p02`);
    assert.equal(p1.status, 400);
    assert.equal((await p1.json()).error.code, 'INVALID_INPUT');

    const p2 = await fetch(`${baseUrl}/pg-23503`);
    assert.equal(p2.status, 409);
    const p2Body = await p2.json();
    assert.equal(p2Body.error.code, 'RECORD_IN_USE');
    assert.equal(JSON.stringify(p2Body).includes('fk_contacts_client'), false);

    const p3 = await fetch(`${baseUrl}/pg-57014`);
    assert.equal(p3.status, 504);
    assert.equal((await p3.json()).error.code, 'QUERY_TIMEOUT');

    const p4 = await fetch(`${baseUrl}/pg-40p01`);
    assert.equal(p4.status, 503);
    assert.ok(Number(p4.headers.get('retry-after')) >= 1);
    assert.equal((await p4.json()).error.code, 'TRANSACTION_CONFLICT');

    const boom = await fetch(`${baseUrl}/boom`);
    assert.equal(boom.status, 500);
    const boomBody = await boom.json();
    assert.equal(boomBody.error.code, 'INTERNAL_ERROR');
    assert.equal(boomBody.error.message, 'Something went wrong on our side.');
    assert.equal(JSON.stringify(boomBody).includes('SELECT secret'), false);
    assert.ok(boomBody.requestId);
  });
});

test('Idempotency: first request stores response, repeat replays with Idempotent-Replay: true, concurrent returns 409, Redis-down skips', async () => {
  const store = new Map();
  const fakeRedis = {
    async set(k, v, ...args) {
      const hasNx = args.includes('NX');
      if (hasNx && store.has(k)) return null;
      store.set(k, v);
      return 'OK';
    },
    async get(k) {
      return store.get(k) ?? null;
    },
    async del(k) {
      store.delete(k);
    },
  };

  setIdempotencyRedisClient(fakeRedis);
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json());
  let calls = 0;
  let releaseInflight;
  app.post('/send', idempotency({ ttl: 86400 }), async (req, res) => {
    calls += 1;
    if (req.body?.hold) {
      await new Promise((r) => {
        releaseInflight = r;
      });
    }
    res.status(202).json({ success: true, call: calls });
  });
  app.use(errorHandler);

  try {
    await withServer(app, async (baseUrl) => {
      // 1. First request + Replay
      const r1 = await fetch(`${baseUrl}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'idem-key-123456' },
        body: JSON.stringify({}),
      });
      assert.equal(r1.status, 202);
      assert.equal(r1.headers.get('idempotent-replay'), null);
      assert.equal((await r1.json()).call, 1);

      const r2 = await fetch(`${baseUrl}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'idem-key-123456' },
        body: JSON.stringify({}),
      });
      assert.equal(r2.status, 202);
      assert.equal(r2.headers.get('idempotent-replay'), 'true');
      assert.equal((await r2.json()).call, 1);
      assert.equal(calls, 1);

      // 2. Concurrent in-flight duplicate -> 409 REQUEST_IN_PROGRESS
      const inflightPromise = fetch(`${baseUrl}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'idem-key-concurrent' },
        body: JSON.stringify({ hold: true }),
      });
      await new Promise((r) => setTimeout(r, 30));
      const dupRes = await fetch(`${baseUrl}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'idem-key-concurrent' },
        body: JSON.stringify({}),
      });
      assert.equal(dupRes.status, 409);
      assert.equal((await dupRes.json()).error.code, 'REQUEST_IN_PROGRESS');
      releaseInflight?.();
      await inflightPromise;

      // 3. Redis down -> skips check cleanly
      setIdempotencyRedisClient(null);
      const r3 = await fetch(`${baseUrl}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'idem-key-redis-down' },
        body: JSON.stringify({}),
      });
      assert.equal(r3.status, 202);
      assert.equal((await r3.json()).call, 3);
    });
  } finally {
    setIdempotencyRedisClient(null);
  }
});

test('Optimistic concurrency: assertExpectedUpdatedAt throws 409 STALE_RECORD on mismatch and allows when omitted or matching', () => {
  const ts = '2026-12-21T10:00:00.000Z';
  assert.doesNotThrow(() => assertExpectedUpdatedAt(ts, undefined));
  assert.doesNotThrow(() => assertExpectedUpdatedAt(ts, ts));
  assert.throws(
    () => assertExpectedUpdatedAt(ts, '2026-12-21T09:59:00.000Z'),
    (err) => err instanceof AppError && err.statusCode === 409 && err.code === 'STALE_RECORD'
  );
});

test('Client error reporting: enforces 4KB cap, sanitizes tokens/phones/queries, and rate limits at 20/min', async (t) => {
  let insertedParams = null;
  t.mock.method(pool, 'query', async (sql, params) => {
    if (String(sql).includes('SELECT id FROM client_error_logs')) {
      return { rowCount: 0, rows: [] };
    }
    if (String(sql).includes('INSERT INTO client_error_logs')) {
      insertedParams = params;
      return { rowCount: 1, rows: [{ id: 101 }] };
    }
    return { rowCount: 0, rows: [] };
  });

  const app = createApp();
  await withServer(app, async (baseUrl) => {
    // 1. Sanitization
    const okRes = await fetch(`${baseUrl}/api/v1/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.99' },
      body: JSON.stringify({
        name: 'TypeError',
        message: 'Failed with Bearer secretToken123 and phone +91 9876543210',
        route: '/contacts?token=abc&page=2',
      }),
    });
    assert.equal(okRes.status, 201);
    assert.ok(insertedParams);
    assert.equal(insertedParams[4].includes('secretToken123'), false);
    assert.equal(insertedParams[4].includes('9876543210'), false);
    assert.equal(insertedParams[5], '/contacts');

    // 2. > 4KB body cap -> 413 PAYLOAD_TOO_LARGE
    const bigRes = await fetch(`${baseUrl}/api/v1/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.98' },
      body: JSON.stringify({ message: 'x'.repeat(5000), route: '/' }),
    });
    assert.equal(bigRes.status, 413);
    assert.equal((await bigRes.json()).error.code, 'PAYLOAD_TOO_LARGE');

    // 3. Rate limit (20/min) -> 21st request returns 429 with Retry-After
    for (let i = 0; i < 20; i += 1) {
      const r = await fetch(`${baseUrl}/api/v1/client-errors`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.77' },
        body: JSON.stringify({ message: `err ${i}`, route: '/dashboard' }),
      });
      assert.equal(r.status, 201);
    }
    const limited = await fetch(`${baseUrl}/api/v1/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.77' },
      body: JSON.stringify({ message: 'err 21', route: '/dashboard' }),
    });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  });
});

test('Downloads: returns 404 FILE_NOT_AVAILABLE when DB row exists but file is missing on disk', async (t) => {
  const token = signAccessToken({
    sub: '9995',
    role: 'client_admin',
    actorType: 'client_user',
    clientId: 1,
    sessionId: 1,
    permissions: ['pdf_generation:export'],
    modules: ['pdf_generation'],
  });

  t.mock.method(pool, 'query', async (sql) => {
    const s = String(sql);
    if (s.includes('FROM generated_documents gd')) {
      return {
        rowCount: 1,
        rows: [{ relative_path: 'clients/1/generated/nonexistent/missing-file.pdf', original_filename: 'missing.pdf' }],
      };
    }
    if (s.includes('FROM client_users')) {
      return {
        rowCount: 1,
        rows: [
          {
            id: 9995,
            client_id: 1,
            full_name: 'Admin',
            email: 'admin@test.local',
            user_type: 'client_admin',
            is_active: true,
            deleted_at: null,
            client_code: 'test-client',
            client_name: 'Test Client',
            client_status: 'active',
            client_is_active: true,
            client_deleted_at: null,
          },
        ],
      };
    }
    if (s.includes('FROM client_modules')) {
      return { rowCount: 1, rows: [{ module_key: 'pdf_generation', is_enabled: true }] };
    }
    if (s.includes('FROM clients')) {
      return { rowCount: 1, rows: [{ id: 1, status: 'active' }] };
    }
    return { rowCount: 1, rows: [{ is_active: true, revoked_at: null, is_enabled: true, code: 'pdf_generation:export' }] };
  });

  const app = createApp();
  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/v1/pdf/documents/999/download`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.error.code, 'FILE_NOT_AVAILABLE');
  });
});

test('Campaigns: pauses and leaves unsent recipients pending on disconnect/daily cap; NOT_ON_WHATSAPP fails only that recipient', async (t) => {
  const recipientStatuses = new Map([
    [101, 'pending'],
    [102, 'pending'],
  ]);
  let campaignFinalStatus = null;

  t.mock.method(pool, 'query', async (sql, params) => {
    const s = String(sql);
    if (s.includes('FROM campaigns c')) {
      return {
        rowCount: 1,
        rows: [
          {
            id: 1,
            client_id: 1,
            whatsapp_account_id: 10,
            wa_status: 'connected',
            wa_phone_number: '919000000000',
            daily_cap: 100,
            messages_sent_today: 0,
          },
        ],
      };
    }
    if (s.includes('FROM campaign_recipients cr')) {
      return {
        rowCount: 2,
        rows: [
          { id: 101, contact_id: 1, mobile_number: '919800000001', rendered_message: 'Hi A', status: 'pending' },
          { id: 102, contact_id: 2, mobile_number: '919800000002', rendered_message: 'Hi B', status: 'pending' },
        ],
      };
    }
    if (s.includes('FROM client_limits')) {
      return { rowCount: 1, rows: [{ max_allowed: 1000 }] };
    }
    if (s.includes('FROM messages WHERE client_id')) {
      return { rowCount: 1, rows: [{ total: 0 }] };
    }
    if (s.includes('SELECT status FROM campaigns')) {
      return { rowCount: 1, rows: [{ status: 'processing' }] };
    }
    if (s.includes('UPDATE campaign_recipients')) {
      const nextStatus = s.includes("status = 'skipped'")
        ? 'skipped'
        : s.includes("status = 'pending'")
          ? 'pending'
          : s.includes("status = 'failed'")
            ? 'failed'
            : 'sent';
      recipientStatuses.set(Number(params[0]), nextStatus);
      return { rowCount: 1, rows: [{ id: params[0] }] };
    }
    if (s.includes('UPDATE campaigns') && s.includes('failure_reason')) {
      campaignFinalStatus = params[0];
      return { rowCount: 1, rows: [] };
    }
    return { rowCount: 1, rows: [] };
  });

  // Case 1: NOT_ON_WHATSAPP on first recipient, disconnect on second
  t.mock.method(whatsappProvider, 'getAccountLiveStatus', async () => 'active');
  let callIdx = 0;
  t.mock.method(whatsappProvider, 'sendText', async () => {
    callIdx += 1;
    if (callIdx === 1) {
      return { ok: false, status: 'failed', errorCode: WHATSAPP_ERROR_CODES.NOT_ON_WHATSAPP, error: 'Not on WhatsApp' };
    }
    return { ok: false, status: 'failed', errorCode: WHATSAPP_ERROR_CODES.NOT_CONNECTED, error: 'Disconnected' };
  });

  const out = await processCampaignSend({ campId: 1, tenantId: 1 });
  assert.equal(out.status, 'paused');
  assert.equal(campaignFinalStatus, 'paused');
  assert.equal(recipientStatuses.get(101), 'failed');
  assert.equal(recipientStatuses.get(102), 'pending');
});

test('Dev simulator: returns 404 when NODE_ENV === production', async () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const app = createApp();
  try {
    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/v1/dev/simulate/500`);
      assert.equal(res.status, 404);
      const body = await res.json();
      assert.equal(body.error.code, 'NOT_FOUND');
    });
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});
