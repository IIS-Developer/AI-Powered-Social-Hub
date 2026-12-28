import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ACTOR_TYPES, MODULE_KEYS, PERMISSIONS } from '@social-hub/shared';
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { hashPassword } from '../src/utils/password.js';
import { invalidateAuthContext } from '../src/services/permissions.service.js';
import { setIdempotencyRedisClient } from '../src/middlewares/idempotency.middleware.js';
import { sanitizeErrorString, redactMetadata } from '../src/services/errorLog.service.js';
import { signSendVerifyToken, verifySendVerifyToken } from '../src/modules/auth/sendVerifyToken.service.js';
import { whatsappProvider } from '../src/modules/whatsapp/whatsappProvider.adapter.js';

async function withServer(fn) {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  try {
    await fn(`${origin}/api/v1`, origin);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function createInMemoryDbMock(passwordHash) {
  const tokenRows = new Map();
  const auditRows = [];
  const state = {
    role: 'client_admin',
    userId: 10,
    clientId: 1,
    sessionId: 1,
    permissions: Object.values(PERMISSIONS),
    staffAssignedAccounts: new Set([5]),
    waStatus: 'connected',
    waLiveStatus: 'active',
    campaigns: new Map([
      [12, { id: 12, client_id: 1, whatsapp_account_id: 5, status: 'pending', bullmq_job_id: null }],
      [13, { id: 13, client_id: 1, whatsapp_account_id: 5, status: 'pending', bullmq_job_id: null }],
      [14, { id: 14, client_id: 1, whatsapp_account_id: 6, status: 'pending', bullmq_job_id: null }],
      [20, { id: 20, client_id: 2, whatsapp_account_id: 7, status: 'pending', bullmq_job_id: null }],
    ]),
    pdfJobs: new Map([
      [5, { id: 5, client_id: 1, status: 'completed' }],
      [9, { id: 9, client_id: 2, status: 'completed' }],
    ]),
  };

  const queryHandler = async (text, params = []) => {
    const sql = String(text || '');

    if (sql.includes('FROM user_devices')) {
      return { rows: [{ id: Number(params[0] || 1), is_active: true, revoked_at: null, replaced_by_newer: false }], rowCount: 1 };
    }
    if (sql.includes('FROM system_admins')) {
      return {
        rows: [{ id: 1, full_name: 'Super Admin', email: 'super@test.local', password_hash: passwordHash, is_active: true }],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM client_users u')) {
      return {
        rows: [
          {
            id: state.userId,
            client_id: state.clientId,
            full_name: 'Client User',
            email: 'admin@test.local',
            user_type: state.role,
            is_active: true,
            deleted_at: null,
            client_code: 'demo',
            client_name: 'Demo',
            client_status: 'active',
            client_is_active: true,
            client_deleted_at: null,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM client_users WHERE id = $1')) {
      if (Number(params[0]) !== state.userId || Number(params[1]) !== state.clientId) {
        return { rows: [], rowCount: 0 };
      }
      return {
        rows: [{ id: state.userId, email: 'admin@test.local', password_hash: passwordHash, is_active: true, deleted_at: null }],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM client_modules')) {
      return {
        rows: Object.values(MODULE_KEYS).map((m) => ({ module_key: m })),
        rowCount: Object.values(MODULE_KEYS).length,
      };
    }
    if (sql.includes('FROM user_permission_overrides')) {
      return {
        rows: state.permissions.map((p) => ({ code: p, effect: 'allow' })),
        rowCount: state.permissions.length,
      };
    }
    if (sql.includes('FROM role_permissions')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('FROM client_limits')) {
      return {
        rows: [
          {
            max_users: 10,
            max_devices_per_user: 5,
            max_whatsapp_accounts: 5,
            max_monthly_messages: 5000,
            max_monthly_pdfs: 5000,
            max_storage_mb: 1024,
            max_allowed: 5000,
          },
        ],
        rowCount: 1,
      };
    }

    // Audit logs count & insert
    if (sql.includes("action = 'SEND_VERIFY_FAILED'") && sql.includes('COUNT(*)')) {
      const [actorType, actorId] = params;
      const matching = auditRows.filter(
        (r) => r.actor_type === actorType && Number(r.actor_id) === Number(actorId) && r.action === 'SEND_VERIFY_FAILED'
      );
      return {
        rows: [{ cnt: matching.length, oldest_at: matching[0]?.created_at || null }],
        rowCount: 1,
      };
    }
    if (sql.includes('INSERT INTO audit_logs')) {
      auditRows.push({
        client_id: params[0],
        actor_type: params[1],
        actor_id: params[2],
        action: params[3],
        entity_type: params[4],
        entity_id: params[5],
        metadata: JSON.parse(params[6] || '{}'),
        created_at: new Date().toISOString(),
      });
      return { rows: [], rowCount: 1 };
    }

    // Token store
    if (sql.includes('DELETE FROM send_verification_tokens')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('INSERT INTO send_verification_tokens')) {
      const [jti, actorType, userId, clientId, sessionId, whatsappAccountId, purpose, targetId, targetScope] = params;
      tokenRows.set(jti, {
        id: tokenRows.size + 1,
        jti,
        actor_type: actorType,
        user_id: Number(userId),
        client_id: clientId !== null && clientId !== undefined ? Number(clientId) : null,
        session_id: Number(sessionId),
        whatsapp_account_id: Number(whatsappAccountId),
        purpose,
        target_id: targetId !== null && targetId !== undefined ? Number(targetId) : null,
        target_scope: targetScope || null,
        expires_at: Date.now() + 120_000,
        used_at: null,
      });
      return { rows: [{ id: tokenRows.size }], rowCount: 1 };
    }
    if (sql.includes('UPDATE send_verification_tokens')) {
      const [jti, actorType, userId, sessionId, purpose, clientId, waId, targetId, targetScope] = params;
      const row = tokenRows.get(jti);
      const matches =
        row &&
        row.used_at === null &&
        row.expires_at > Date.now() &&
        row.actor_type === actorType &&
        row.user_id === Number(userId) &&
        row.session_id === Number(sessionId) &&
        row.purpose === purpose &&
        (row.client_id ?? null) === (clientId !== null && clientId !== undefined ? Number(clientId) : null) &&
        row.whatsapp_account_id === Number(waId) &&
        (targetId === null || targetId === undefined || row.target_id === Number(targetId)) &&
        (targetScope === null || targetScope === undefined || row.target_scope === targetScope);
      if (!matches) return { rows: [], rowCount: 0 };
      row.used_at = new Date().toISOString();
      return { rows: [{ id: row.id }], rowCount: 1 };
    }

    // Staff WhatsApp assignment
    if (sql.includes('FROM whatsapp_account_users')) {
      const accId = Number(params[1]);
      return state.staffAssignedAccounts.has(accId) ? { rows: [{ '?column?': 1 }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }

    // WhatsApp accounts
    if (sql.includes('FROM whatsapp_accounts')) {
      const accId = Number(params[0]);
      if (![5, 6].includes(accId)) return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            id: accId,
            client_id: 1,
            phone_number: '919999999999',
            status: state.waStatus,
            daily_cap: 250,
            messages_sent_today: 0,
          },
        ],
        rowCount: 1,
      };
    }

    // Campaigns
    if (sql.includes('FROM campaigns c') && sql.includes('JOIN whatsapp_accounts wa')) {
      const campId = Number(params[0]);
      const clientId = Number(params[1]);
      const camp = state.campaigns.get(campId);
      if (!camp || camp.client_id !== clientId) return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            ...camp,
            wa_status: state.waStatus,
            wa_phone_number: '919999999999',
            wa_client_id: camp.client_id,
            daily_cap: 250,
            messages_sent_today: 0,
            last_activity_at: null,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM campaigns WHERE id = $1 AND client_id = $2')) {
      const camp = state.campaigns.get(Number(params[0]));
      if (!camp || camp.client_id !== Number(params[1])) return { rows: [], rowCount: 0 };
      return { rows: [camp], rowCount: 1 };
    }
    if (sql.includes('FROM campaign_recipients') && sql.includes('COUNT(*)')) {
      if (sql.includes("cr.status = 'failed'")) {
        return { rows: [{ cnt: 2 }], rowCount: 1 };
      }
      return { rows: [{ cnt: 3 }], rowCount: 1 };
    }
    if (sql.includes('FROM campaign_recipients')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('UPDATE campaigns')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM contacts WHERE client_id = $1')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('INSERT INTO message_templates')) {
      return { rows: [{ id: 99 }], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO campaigns')) {
      return { rows: [{ id: 88, total_recipients: 1 }], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO contacts')) {
      return { rows: [{ id: 77, mobile_number: '919876543210', is_opted_out: false, deleted_at: null }], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO campaign_recipients')) {
      return { rows: [], rowCount: 1 };
    }

    // PDF jobs & delivery
    if (sql.includes('FROM pdf_generation_jobs WHERE id = $1 AND client_id = $2')) {
      const job = state.pdfJobs.get(Number(params[0]));
      if (!job || job.client_id !== Number(params[1])) return { rows: [], rowCount: 0 };
      return { rows: [job], rowCount: 1 };
    }
    if (sql.includes('FROM generated_documents gd')) {
      return { rows: [{ cnt: 2, opted_out_cnt: 0 }], rowCount: 1 };
    }
    if (sql.includes('FROM document_delivery dd')) {
      if (sql.includes('COUNT(*)')) return { rows: [{ cnt: 1 }], rowCount: 1 };
      if (sql.includes('DISTINCT dd.whatsapp_account_id')) return { rows: [{ whatsapp_account_id: 5 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('UPDATE document_delivery')) {
      return { rows: [], rowCount: 1 };
    }

    return { rows: [], rowCount: 0 };
  };

  return { state, tokenRows, auditRows, queryHandler };
}

test('Step-Up Send Verification: full security, binding, race, idempotency, and flag behavior', async () => {
  const passwordHash = await hashPassword('Secret@123');
  const dbMock = createInMemoryDbMock(passwordHash);

  const origPoolQuery = pool.query.bind(pool);
  const origConnect = pool.connect.bind(pool);
  const origGetLiveStatus = whatsappProvider.getAccountLiveStatus.bind(whatsappProvider);
  const origFlag = env.requireSendVerification;

  pool.query = dbMock.queryHandler;
  pool.connect = async () => ({
    query: dbMock.queryHandler,
    release: () => {},
  });
  whatsappProvider.getAccountLiveStatus = async () => dbMock.state.waLiveStatus;
  invalidateAuthContext({ userId: 10, actorType: ACTOR_TYPES.CLIENT_USER });

  const makeAuthHeader = ({ userId = 10, clientId = 1, role = 'client_admin', sessionId = 1 } = {}) => {
    const token = signAccessToken({
      sub: userId,
      actorType: ACTOR_TYPES.CLIENT_USER,
      clientId,
      role,
      sessionId,
    });
    return `Bearer ${token}`;
  };

  try {
    await withServer(async (baseUrl, origin) => {
      // 1. CORS preflight allows x-send-verify-token
      const preflight = await fetch(`${baseUrl}/campaigns/12/send`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:3000',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization,content-type,x-send-verify-token,idempotency-key',
        },
      });
      assert.equal(preflight.status, 204);
      const allowHeaders = String(preflight.headers.get('access-control-allow-headers') || '').toLowerCase();
      assert.ok(allowHeaders.includes('x-send-verify-token'));

      // 2. Flag OFF: guarded routes work without a token
      env.requireSendVerification = false;
      const flagOffRes = await fetch(`${baseUrl}/campaigns/12/send`, {
        method: 'POST',
        headers: { Authorization: makeAuthHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (flagOffRes.status !== 202) {
        assert.fail(`Expected 202, got ${flagOffRes.status}: ${JSON.stringify(await flagOffRes.json())}`);
      }

      // Turn Flag ON for remaining tests
      env.requireSendVerification = true;

      // /auth/me includes requireSendVerification: true
      const meRes = await fetch(`${baseUrl}/auth/me`, {
        headers: { Authorization: makeAuthHeader() },
      });
      assert.equal(meRes.status, 200);
      const meJson = await meRes.json();
      assert.equal(meJson.data.requireSendVerification, true);
      assert.equal(meJson.data.user.requireSendVerification, true);

      // 3. Missing token -> 403 SEND_VERIFY_TOKEN_REQUIRED (never 401)
      const missingRes = await fetch(`${baseUrl}/campaigns/12/send`, {
        method: 'POST',
        headers: { Authorization: makeAuthHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(missingRes.status, 403);
      assert.equal((await missingRes.json()).error.code, 'SEND_VERIFY_TOKEN_REQUIRED');

      // 4. Garbage token -> 403 SEND_VERIFY_TOKEN_INVALID (never 401)
      const garbageRes = await fetch(`${baseUrl}/campaigns/12/send`, {
        method: 'POST',
        headers: {
          Authorization: makeAuthHeader(),
          'Content-Type': 'application/json',
          'x-send-verify-token': 'not-a-valid-jwt',
        },
        body: JSON.stringify({}),
      });
      assert.equal(garbageRes.status, 403);
      assert.equal((await garbageRes.json()).error.code, 'SEND_VERIFY_TOKEN_INVALID');

      // 5. Login JWT rejected as send token; send token rejected by /auth/me
      const loginJwt = signAccessToken({ sub: 10, actorType: ACTOR_TYPES.CLIENT_USER, clientId: 1, role: 'client_admin', sessionId: 1 });
      const crossUseSend = await fetch(`${baseUrl}/campaigns/12/send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${loginJwt}`, 'x-send-verify-token': loginJwt },
      });
      assert.equal(crossUseSend.status, 403);
      assert.equal((await crossUseSend.json()).error.code, 'SEND_VERIFY_TOKEN_INVALID');

      const { token: mintedRaw } = signSendVerifyToken({
        sub: 10,
        actorType: ACTOR_TYPES.CLIENT_USER,
        clientId: 1,
        sessionId: 1,
        whatsappAccountId: 5,
        purpose: 'campaign_send',
        targetId: 12,
      });
      assert.ok(verifySendVerifyToken(mintedRaw));
      const crossUseMe = await fetch(`${baseUrl}/auth/me`, {
        headers: { Authorization: `Bearer ${mintedRaw}` },
      });
      assert.equal(crossUseMe.status, 401);

      // 6. pause, cancel, preview work without send token even when flag is ON
      for (const safeAction of ['pause', 'cancel', 'preview']) {
        const safeRes = await fetch(`${baseUrl}/campaigns/12/${safeAction}`, {
          method: 'POST',
          headers: { Authorization: makeAuthHeader() },
        });
        assert.equal(safeRes.status, 200, `${safeAction} should succeed without send token`);
      }

      // 7. Disconnected WhatsApp -> 409 WHATSAPP_NOT_CONNECTED (and does NOT increment SEND_VERIFY_FAILED)
      dbMock.state.waLiveStatus = 'disconnected';
      const disconnMint = await fetch(`${baseUrl}/auth/verify-send-credentials`, {
        method: 'POST',
        headers: { Authorization: makeAuthHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@test.local',
          password: 'Secret@123',
          whatsappAccountId: 5,
          purpose: 'campaign_send',
          targetId: 12,
        }),
      });
      assert.equal(disconnMint.status, 409);
      assert.equal((await disconnMint.json()).error.code, 'WHATSAPP_NOT_CONNECTED');
      assert.equal(dbMock.auditRows.filter((a) => a.action === 'SEND_VERIFY_FAILED').length, 0);
      dbMock.state.waLiveStatus = 'active';

      // 8. Minting for nonexistent / other-tenant target -> 404; mismatched WA account -> 403
      const notFoundMint = await fetch(`${baseUrl}/auth/verify-send-credentials`, {
        method: 'POST',
        headers: { Authorization: makeAuthHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@test.local',
          password: 'Secret@123',
          whatsappAccountId: 5,
          purpose: 'campaign_send',
          targetId: 20, // belongs to client 2
        }),
      });
      assert.equal(notFoundMint.status, 404);

      const mismatchWaMint = await fetch(`${baseUrl}/auth/verify-send-credentials`, {
        method: 'POST',
        headers: { Authorization: makeAuthHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@test.local',
          password: 'Secret@123',
          whatsappAccountId: 6, // campaign 12 uses account 5
          purpose: 'campaign_send',
          targetId: 12,
        }),
      });
      assert.equal(mismatchWaMint.status, 403);
      assert.equal((await mismatchWaMint.json()).error.code, 'WHATSAPP_ACCOUNT_MISMATCH');

      // 9. Staff without send permission or without account assignment cannot mint
      dbMock.state.role = 'client_staff';
      dbMock.state.permissions = [PERMISSIONS.CAMPAIGNS_VIEW];
      invalidateAuthContext({ userId: 10, actorType: ACTOR_TYPES.CLIENT_USER });
      const staffNoPerm = await fetch(`${baseUrl}/auth/verify-send-credentials`, {
        method: 'POST',
        headers: { Authorization: makeAuthHeader({ role: 'client_staff' }), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@test.local',
          password: 'Secret@123',
          whatsappAccountId: 5,
          purpose: 'campaign_send',
          targetId: 12,
        }),
      });
      assert.equal(staffNoPerm.status, 403);
      assert.equal((await staffNoPerm.json()).error.code, 'FORBIDDEN_PERMISSION');

      dbMock.state.permissions = [PERMISSIONS.CAMPAIGNS_SEND];
      dbMock.state.staffAssignedAccounts = new Set(); // unassigned
      invalidateAuthContext({ userId: 10, actorType: ACTOR_TYPES.CLIENT_USER });
      const staffUnassigned = await fetch(`${baseUrl}/auth/verify-send-credentials`, {
        method: 'POST',
        headers: { Authorization: makeAuthHeader({ role: 'client_staff' }), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@test.local',
          password: 'Secret@123',
          whatsappAccountId: 5,
          purpose: 'campaign_send',
          targetId: 12,
        }),
      });
      assert.equal(staffUnassigned.status, 403);
      assert.equal((await staffUnassigned.json()).error.code, 'WHATSAPP_NOT_ASSIGNED');

      // Restore admin
      dbMock.state.role = 'client_admin';
      dbMock.state.permissions = Object.values(PERMISSIONS);
      dbMock.state.staffAssignedAccounts = new Set([5]);
      invalidateAuthContext({ userId: 10, actorType: ACTOR_TYPES.CLIENT_USER });

      // 10. Mint valid token & test binding mismatches (wrong target, wrong purpose, wrong session, wrong WA account)
      const mintOk = await fetch(`${baseUrl}/auth/verify-send-credentials`, {
        method: 'POST',
        headers: { Authorization: makeAuthHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'ADMIN@TEST.LOCAL', // case-insensitive email
          password: 'Secret@123',
          whatsappAccountId: 5,
          purpose: 'campaign_send',
          targetId: 12,
        }),
      });
      assert.equal(mintOk.status, 200);
      const verifyToken = (await mintOk.json()).data.verificationToken;

      // Wrong campaign ID (13 instead of 12) -> 403 INVALID, token NOT consumed
      const wrongTarget = await fetch(`${baseUrl}/campaigns/13/send`, {
        method: 'POST',
        headers: { Authorization: makeAuthHeader(), 'x-send-verify-token': verifyToken },
      });
      assert.equal(wrongTarget.status, 403);
      assert.equal((await wrongTarget.json()).error.code, 'SEND_VERIFY_TOKEN_INVALID');

      // Wrong purpose (retry instead of send) -> 403 INVALID
      const wrongPurpose = await fetch(`${baseUrl}/campaigns/12/retry`, {
        method: 'POST',
        headers: { Authorization: makeAuthHeader(), 'x-send-verify-token': verifyToken },
      });
      assert.equal(wrongPurpose.status, 403);

      // Wrong session (sessionId 2 instead of 1) -> 403 INVALID
      const wrongSession = await fetch(`${baseUrl}/campaigns/12/send`, {
        method: 'POST',
        headers: { Authorization: makeAuthHeader({ sessionId: 2 }), 'x-send-verify-token': verifyToken },
      });
      assert.equal(wrongSession.status, 403);

      // 11. Validation error does NOT consume token
      const badSchedule = await fetch(`${baseUrl}/campaigns/12/send`, {
        method: 'POST',
        headers: {
          Authorization: makeAuthHeader(),
          'Content-Type': 'application/json',
          'x-send-verify-token': verifyToken,
        },
        body: JSON.stringify({ scheduledAt: '2020-01-01T00:00:00.000Z' }),
      });
      assert.equal(badSchedule.status, 400);

      // 12. Concurrent race with the same single-use token -> exactly one succeeds
      const [r1, r2] = await Promise.all([
        fetch(`${baseUrl}/campaigns/12/send`, {
          method: 'POST',
          headers: { Authorization: makeAuthHeader(), 'Content-Type': 'application/json', 'x-send-verify-token': verifyToken },
          body: JSON.stringify({}),
        }),
        fetch(`${baseUrl}/campaigns/12/send`, {
          method: 'POST',
          headers: { Authorization: makeAuthHeader(), 'Content-Type': 'application/json', 'x-send-verify-token': verifyToken },
          body: JSON.stringify({}),
        }),
      ]);
      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [202, 403]);

      // 13. Idempotency replay does NOT consume a fresh token
      const redisStore = new Map();
      setIdempotencyRedisClient({
        async set(key, val, _ex, _ttl, nx) {
          if (nx === 'NX' && redisStore.has(key)) return null;
          redisStore.set(key, val);
          return 'OK';
        },
        async get(key) {
          return redisStore.get(key) || null;
        },
        async del(key) {
          redisStore.delete(key);
        },
      });

      const mintForIdem = await fetch(`${baseUrl}/auth/verify-send-credentials`, {
        method: 'POST',
        headers: { Authorization: makeAuthHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@test.local',
          password: 'Secret@123',
          whatsappAccountId: 5,
          purpose: 'pdf_delivery_send',
          targetId: 5,
        }),
      });
      const pdfToken = (await mintForIdem.json()).data.verificationToken;

      const firstPdf = await fetch(`${baseUrl}/pdf/delivery/send`, {
        method: 'POST',
        headers: {
          Authorization: makeAuthHeader(),
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-key-123456',
          'x-send-verify-token': pdfToken,
        },
        body: JSON.stringify({ jobId: 5, whatsappAccountId: 5 }),
      });
      assert.equal(firstPdf.status, 202);

      // Replay with same Idempotency-Key succeeds even though pdfToken was already consumed
      const replayPdf = await fetch(`${baseUrl}/pdf/delivery/send`, {
        method: 'POST',
        headers: {
          Authorization: makeAuthHeader(),
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-key-123456',
          'x-send-verify-token': pdfToken,
        },
        body: JSON.stringify({ jobId: 5, whatsappAccountId: 5 }),
      });
      assert.equal(replayPdf.status, 202);
      assert.equal(replayPdf.headers.get('idempotent-replay'), 'true');
      setIdempotencyRedisClient(null);

      // 14. Wrong email and wrong password return identical 403 INVALID_CREDENTIALS, and 5 failures trigger 429 Retry-After
      const wrongEmailRes = await fetch(`${baseUrl}/auth/verify-send-credentials`, {
        method: 'POST',
        headers: { Authorization: makeAuthHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'wrong@test.local',
          password: 'Secret@123',
          whatsappAccountId: 5,
          purpose: 'campaign_send',
          targetId: 12,
        }),
      });
      assert.equal(wrongEmailRes.status, 403);
      const wrongEmailJson = await wrongEmailRes.json();

      const wrongPassRes = await fetch(`${baseUrl}/auth/verify-send-credentials`, {
        method: 'POST',
        headers: { Authorization: makeAuthHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@test.local',
          password: 'WrongPassword!',
          whatsappAccountId: 5,
          purpose: 'campaign_send',
          targetId: 12,
        }),
      });
      assert.equal(wrongPassRes.status, 403);
      const wrongPassJson = await wrongPassRes.json();

      assert.equal(wrongEmailJson.error.code, 'INVALID_CREDENTIALS');
      assert.equal(wrongPassJson.error.code, 'INVALID_CREDENTIALS');
      assert.equal(wrongEmailJson.error.message, wrongPassJson.error.message);

      // 3 more failures -> total 5
      for (let i = 0; i < 3; i += 1) {
        const failR = await fetch(`${baseUrl}/auth/verify-send-credentials`, {
          method: 'POST',
          headers: { Authorization: makeAuthHeader(), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'admin@test.local',
            password: 'WrongPassword!',
            whatsappAccountId: 5,
            purpose: 'campaign_send',
            targetId: 12,
          }),
        });
        assert.equal(failR.status, 403);
      }

      // 6th attempt -> 429 TOO_MANY_ATTEMPTS with Retry-After
      const lockedRes = await fetch(`${baseUrl}/auth/verify-send-credentials`, {
        method: 'POST',
        headers: { Authorization: makeAuthHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@test.local',
          password: 'Secret@123',
          whatsappAccountId: 5,
          purpose: 'campaign_send',
          targetId: 12,
        }),
      });
      assert.equal(lockedRes.status, 429);
      assert.ok(Number(lockedRes.headers.get('retry-after')) >= 1);
      assert.equal((await lockedRes.json()).error.code, 'TOO_MANY_ATTEMPTS');

      // Audit rows must NEVER contain password or raw email
      const failedAudits = dbMock.auditRows.filter((a) => a.action === 'SEND_VERIFY_FAILED');
      assert.equal(failedAudits.length, 5);
      for (const a of failedAudits) {
        const serialized = JSON.stringify(a.metadata);
        assert.ok(!serialized.includes('WrongPassword!'));
        assert.ok(!serialized.includes('Secret@123'));
        assert.ok(!serialized.includes('admin@test.local'));
        assert.ok(!serialized.includes('wrong@test.local'));
      }

      // 15. Redaction helper checks
      const redactedStr = sanitizeErrorString('password=MyPass123 verificationToken=abc.def.ghi x-send-verify-token=xyz');
      assert.ok(!redactedStr.includes('MyPass123'));
      assert.ok(!redactedStr.includes('abc.def.ghi'));
      const redactedObj = redactMetadata({
        password: 'secret',
        verificationToken: 'tok',
        'x-send-verify-token': 'hdr',
      });
      assert.equal(redactedObj.password, '[REDACTED]');
      assert.equal(redactedObj.verificationToken, '[REDACTED]');
      assert.equal(redactedObj['x-send-verify-token'], '[REDACTED]');
    });
  } finally {
    env.requireSendVerification = origFlag;
    pool.query = origPoolQuery;
    pool.connect = origConnect;
    whatsappProvider.getAccountLiveStatus = origGetLiveStatus;
    setIdempotencyRedisClient(null);
  }
});
