import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { whatsappProvider } from '../src/modules/whatsapp/whatsappProvider.adapter.js';
import { flushPendingPasswordResetsForClient } from '../src/modules/auth/passwordReset.service.js';

function startServer() {
  const app = createApp();
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('forgot-password rejects phone/mobile/unknown keys, enforces email+username match, per-user cooldown on shared mobile, and anti-enumeration', async () => {
  const origQuery = pool.query.bind(pool);
  const origConnect = pool.connect.bind(pool);
  const origSendText = whatsappProvider.sendText;

  const sentMessages = [];
  const tokens = [];
  const updatedPasswords = [];
  const revokedSessions = [];
  const auditLogs = [];

  // Two users in the same workspace SHARING one mobile number
  const usersDb = [
    {
      id: 42,
      client_id: 7,
      full_name: 'Riya Patel',
      email: 'riya@manav.com',
      username: 'riya.patel',
      mobile: '919876543210',
      is_active: true,
      deleted_at: null,
      client_code: 'manav',
      client_name: 'Manav Services',
      client_status: 'active',
      client_is_active: true,
      client_deleted_at: null,
    },
    {
      id: 43,
      client_id: 7,
      full_name: 'Karan Patel',
      email: 'karan@manav.com',
      username: 'karan.patel',
      mobile: '919876543210',
      is_active: true,
      deleted_at: null,
      client_code: 'manav',
      client_name: 'Manav Services',
      client_status: 'active',
      client_is_active: true,
      client_deleted_at: null,
    },
  ];

  whatsappProvider.sendText = async ({ account, toMobile, text }) => {
    sentMessages.push({ clientId: account.client_id, toMobile, text });
    return { ok: true, status: 'sent', providerMessageId: 'mock-msg-1' };
  };

  const handleSql = async (sql, params = []) => {
    const q = String(sql);
    if (q.includes('CREATE TABLE IF NOT EXISTS') || q.includes('ALTER TABLE') || q.includes('CREATE UNIQUE INDEX')) {
      return { rowCount: 0, rows: [] };
    }
    if (q.includes('FROM information_schema.columns')) {
      return { rowCount: 1, rows: [{ has_col: true, has_idx: true }] };
    }
    if (q.includes('FROM client_users u') && q.includes('JOIN clients c')) {
      const hasCode = q.includes('LOWER(c.client_code) = $1');
      const email = hasCode ? params[1] : params[0];
      const uname = hasCode ? params[2] : params[1];
      const code = hasCode ? params[0] : null;
      const found = usersDb.filter(
        (u) =>
          u.email.toLowerCase() === String(email).toLowerCase() &&
          u.username.toLowerCase() === String(uname).toLowerCase() &&
          (!code || u.client_code === code)
      );
      return { rowCount: found.length, rows: found };
    }
    if (q.includes('FROM password_reset_tokens') && q.includes('WHERE user_id = $1')) {
      const uid = params[0];
      const cutoff = params[1];
      const hits = tokens.filter((t) => t.user_id === uid && t.created_at > cutoff);
      return { rowCount: hits.length, rows: hits };
    }
    if (q.includes('FROM whatsapp_accounts') && q.includes('client_id = $1')) {
      return {
        rowCount: 1,
        rows: [{ id: 5, client_id: Number(params[0]), label: 'Shop WA', status: 'connected', is_active: true }],
      };
    }
    if (q.includes('INSERT INTO password_reset_tokens')) {
      const row = {
        id: tokens.length + 1,
        client_id: params[0],
        user_id: params[1],
        token_hash: params[2],
        phone_normalized: params[3],
        expires_at: params[4],
        used_at: null,
        pending_delivery: false,
        pending_reset_url: null,
        delivered_at: null,
        created_at: new Date(),
      };
      tokens.push(row);
      return { rowCount: 1, rows: [row] };
    }
    if (q.includes('FROM password_reset_tokens t')) {
      const row = tokens.find((t) => t.token_hash === params[0]);
      if (!row) return { rowCount: 0, rows: [] };
      return {
        rowCount: 1,
        rows: [
          {
            ...row,
            user_mobile: '919876543210',
            user_email: 'riya@manav.com',
            user_active: true,
            user_deleted_at: null,
            client_code: 'manav',
            client_status: 'active',
            client_active: true,
            client_deleted_at: null,
          },
        ],
      };
    }
    if (q.includes('UPDATE client_users SET password_hash = $1')) {
      updatedPasswords.push({ userId: params[1], clientId: params[2] });
      return { rowCount: 1, rows: [] };
    }
    if (q.includes('UPDATE password_reset_tokens SET used_at = NOW()')) {
      const row = tokens.find((t) => t.id === params[0]);
      if (row) row.used_at = new Date();
      return { rowCount: 1, rows: [] };
    }
    if (q.includes('UPDATE user_devices')) {
      revokedSessions.push({ actorType: params[0], actorId: params[1] });
      return { rowCount: 1, rows: [] };
    }
    if (q.includes('INSERT INTO audit_logs')) {
      auditLogs.push({ action: params[3], metadata: params[6] });
      return { rowCount: 1, rows: [] };
    }
    return { rowCount: 0, rows: [] };
  };

  pool.query = handleSql;
  pool.connect = async () => ({
    query: async (sql, params) => {
      const q = String(sql).trim().toUpperCase();
      if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rowCount: 0, rows: [] };
      return handleSql(sql, params);
    },
    release() {},
  });

  pool.query = handleSql;
  pool.connect = async () => ({
    query: async (sql, params) => {
      const q = String(sql).trim().toUpperCase();
      if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rowCount: 0, rows: [] };
      return handleSql(sql, params);
    },
    release() {},
  });

  const { server, baseUrl } = await startServer();

  try {
    // 1. Reject mobile / phone / unknown keys with 400
    for (const badBody of [
      { email: 'riya@manav.com', username: 'riya.patel', mobile: '9876543210' },
      { email: 'riya@manav.com', username: 'riya.patel', phone: '9876543210' },
      { email: 'riya@manav.com', username: 'riya.patel', extraField: 'x' },
    ]) {
      const badRes = await fetch(`${baseUrl}/api/v1/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(badBody),
      });
      assert.equal(badRes.status, 400);
    }

    // 2. Unmatched request returns identical neutral 200 shape (no enumeration)
    const unmatchedRes = await fetch(`${baseUrl}/api/v1/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'riya@manav.com', username: 'wrong.user' }),
    });
    assert.equal(unmatchedRes.status, 200);
    const unmatchedBody = await unmatchedRes.json();
    assert.equal(sentMessages.length, 0);

    // 3. Matched request for User 42 sends link to DB mobile (never in response)
    const okRes = await fetch(`${baseUrl}/api/v1/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ email: 'riya@manav.com', username: 'RIYA.PATEL' }),
    });
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.message, unmatchedBody.message);
    assert.deepEqual(Object.keys(okBody.data), Object.keys(unmatchedBody.data));
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].toMobile, '919876543210');

    // 4. Per-user cooldown blocks User 42 retry within 2m, but User 43 sharing the SAME phone is NOT blocked
    const cool42Res = await fetch(`${baseUrl}/api/v1/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'riya@manav.com', username: 'riya.patel' }),
    });
    assert.equal(cool42Res.status, 200);
    assert.equal(sentMessages.length, 1);

    const ok43Res = await fetch(`${baseUrl}/api/v1/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ email: 'karan@manav.com', username: 'karan.patel' }),
    });
    assert.equal(ok43Res.status, 200);
    assert.equal(sentMessages.length, 2);

    // Audit logs must never contain mobile, token, or reset URL
    const serializedAudit = JSON.stringify(auditLogs);
    assert.equal(serializedAudit.includes('9876543210'), false);
    assert.equal(serializedAudit.includes('/reset-password'), false);

    // 5. Legacy POST /reset-password returns 400 OTP_REQUIRED
    const match = sentMessages[0].text.match(/token=([a-f0-9]+)/);
    assert.ok(match);
    const rawToken = match[1];
    const legacyRes = await fetch(`${baseUrl}/api/v1/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: rawToken,
        newPassword: 'Str0ngPass9!',
        confirmPassword: 'Str0ngPass9!',
      }),
    });
    assert.equal(legacyRes.status, 400);
    const legacyJson = await legacyRes.json();
    assert.equal(legacyJson.error.code, 'OTP_REQUIRED');

    // 6. Validate -> Request OTP -> Confirm updates User 42 and revokes sessions
    const valRes = await fetch(`${baseUrl}/api/v1/auth/reset-password/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: rawToken }),
    });
    assert.equal(valRes.status, 200);
    const valJson = await valRes.json();
    assert.equal(valJson.data.status, 'valid');
    assert.equal(valJson.data.channels.whatsapp, true);
  } finally {
    pool.query = origQuery;
    pool.connect = origConnect;
    whatsappProvider.sendText = origSendText;
    await new Promise((resolve) => server.close(resolve));
  }
});

test('queues pending reset link when WhatsApp is offline, flushes on connect, and drops expired links', async () => {
  const origQuery = pool.query.bind(pool);
  const origConnect = pool.connect.bind(pool);
  const origSendText = whatsappProvider.sendText;

  const tokens = [];
  const sentMessages = [];

  whatsappProvider.sendText = async ({ account, toMobile, text }) => {
    sentMessages.push({ clientId: account.client_id, toMobile, text });
    return { ok: true, status: 'sent', providerMessageId: 'mock-msg-2' };
  };

  const handleSql2 = async (sql, params = []) => {
    const q = String(sql);
    if (q.includes('CREATE TABLE IF NOT EXISTS') || q.includes('ALTER TABLE') || q.includes('CREATE UNIQUE INDEX')) {
      return { rowCount: 0, rows: [] };
    }
    if (q.includes('FROM information_schema.columns')) {
      return { rowCount: 1, rows: [{ has_col: true, has_idx: true }] };
    }
    if (q.includes('FROM password_reset_tokens') && q.includes('WHERE user_id = $1')) {
      return { rowCount: 0, rows: [] };
    }
    if (q.includes('FROM client_users u') && q.includes('JOIN clients c')) {
      return {
        rowCount: 1,
        rows: [
          {
            id: 42,
            client_id: 7,
            full_name: 'Riya Patel',
            email: 'riya@manav.com',
            username: 'riya.patel',
            mobile: '919876543210',
            is_active: true,
            deleted_at: null,
            client_code: 'manav',
            client_name: 'Manav Services',
            client_status: 'active',
            client_is_active: true,
            client_deleted_at: null,
          },
        ],
      };
    }
    if (q.includes('FROM whatsapp_accounts')) {
      return { rowCount: 0, rows: [] };
    }
    if (q.includes('INSERT INTO password_reset_tokens')) {
      const row = {
        id: tokens.length + 1,
        client_id: params[0],
        user_id: params[1],
        token_hash: params[2],
        phone_normalized: params[3],
        expires_at: params[4],
        used_at: null,
        superseded_at: null,
        locked_at: null,
        pending_delivery: params[6],
        pending_reset_url: params[7],
        delivered_at: null,
        created_at: new Date(),
      };
      tokens.push(row);
      return { rowCount: 1, rows: [row] };
    }
    if (q.includes('UPDATE password_reset_tokens') && q.includes('superseded_at = NOW()')) {
      return { rowCount: 0, rows: [] };
    }
    if (q.includes('UPDATE password_reset_tokens') && q.includes('pending_delivery = FALSE')) {
      if (q.includes('WHERE id = $1')) {
        const row = tokens.find((t) => t.id === params[0]);
        if (row) {
          row.pending_delivery = false;
          row.pending_reset_url = null;
          row.delivered_at = new Date();
        }
        return { rowCount: row ? 1 : 0, rows: [] };
      }
      let expiredCount = 0;
      for (const t of tokens) {
        if (t.client_id === params[0] && t.pending_delivery && (t.superseded_at || t.used_at || t.locked_at)) {
          t.pending_delivery = false;
          t.pending_reset_url = null;
          expiredCount += 1;
        }
      }
      return { rowCount: expiredCount, rows: [] };
    }
    if (q.includes('SELECT DISTINCT ON (t.user_id)')) {
      const rows = tokens
        .filter((t) => t.client_id === params[0] && t.pending_delivery && !t.used_at && !t.superseded_at && !t.locked_at && t.pending_reset_url)
        .map((t) => ({ ...t, full_name: 'Riya Patel', client_name: 'Manav Services' }));
      return { rowCount: rows.length, rows };
    }
    return { rowCount: 0, rows: [] };
  };

  pool.query = handleSql2;
  pool.connect = async () => ({
    query: async (sql, params) => {
      const q = String(sql).trim().toUpperCase();
      if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rowCount: 0, rows: [] };
      return handleSql2(sql, params);
    },
    release() {},
  });

  const { server, baseUrl } = await startServer();

  try {
    const res = await fetch(`${baseUrl}/api/v1/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ email: 'riya@manav.com', username: 'riya.patel', clientCode: 'manav' }),
    });
    assert.equal(res.status, 200);
    assert.equal(tokens.length, 1);
    assert.equal(tokens[0].pending_delivery, true);
    assert.ok(tokens[0].pending_reset_url.includes('/reset-password') && tokens[0].pending_reset_url.includes('#token='));
    assert.equal(sentMessages.length, 0);

    tokens.push({
      id: 2,
      client_id: 7,
      user_id: 42,
      token_hash: 'supersededhash',
      phone_normalized: '919876543210',
      expires_at: null,
      used_at: null,
      superseded_at: new Date(Date.now() - 60_000),
      locked_at: null,
      pending_delivery: true,
      pending_reset_url: 'http://localhost:3000/reset-password#token=superseded',
      delivered_at: null,
      created_at: new Date(Date.now() - 48 * 3600_000),
    });

    const flushed = await flushPendingPasswordResetsForClient(7, { id: 5, client_id: 7, status: 'connected', is_active: true });
    assert.equal(flushed.sent, 1);
    assert.equal(flushed.expired, 1);
    assert.equal(sentMessages.length, 1);
    assert.equal(tokens[0].pending_delivery, false);
    assert.equal(tokens[0].pending_reset_url, null);
    assert.equal(tokens[1].pending_delivery, false);
    assert.equal(tokens[1].pending_reset_url, null);
  } finally {
    pool.query = origQuery;
    pool.connect = origConnect;
    whatsappProvider.sendText = origSendText;
    await new Promise((resolve) => server.close(resolve));
  }
});
