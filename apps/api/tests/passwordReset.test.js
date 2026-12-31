import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { normalizeIndianMobile } from '../src/utils/phone.js';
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

test('normalizeIndianMobile enforces 10-digit numbers and normalizes prefixes', () => {
  assert.equal(normalizeIndianMobile('9876543210'), '919876543210');
  assert.equal(normalizeIndianMobile('+91 98765-43210'), '919876543210');
  assert.equal(normalizeIndianMobile('09876543210'), '919876543210');
  assert.equal(normalizeIndianMobile('12345'), null);
  assert.equal(normalizeIndianMobile('abcdefghij'), null);
  assert.equal(normalizeIndianMobile(''), null);
});

test('forgot-password sends WhatsApp link via client sender, enforces cooldown + tenant isolation, and reset-password updates only token user', async () => {
  const origQuery = pool.query.bind(pool);
  const origConnect = pool.connect.bind(pool);
  const origSendText = whatsappProvider.sendText;

  const sentMessages = [];
  const tokens = [];
  const updatedPasswords = [];
  const revokedSessions = [];

  whatsappProvider.sendText = async ({ account, toMobile, text }) => {
    sentMessages.push({ clientId: account.client_id, toMobile, text });
    return { ok: true, status: 'sent', providerMessageId: 'mock-msg-1' };
  };

  const handleSql = async (sql, params = []) => {
    const q = String(sql);
    if (q.includes('CREATE TABLE IF NOT EXISTS password_reset_tokens')) {
      return { rowCount: 0, rows: [] };
    }
    if (q.includes('FROM password_reset_tokens') && q.includes('phone_normalized = $1')) {
      const phone = params[0];
      const cutoff = params[1];
      const hits = tokens.filter((t) => t.phone_normalized === phone && t.created_at > cutoff);
      return { rowCount: hits.length, rows: hits };
    }
    if (q.includes('FROM client_users u') && q.includes('JOIN clients c')) {
      const hasCode = q.includes('LOWER(c.client_code) = $1');
      if (hasCode) {
        return {
          rowCount: 1,
          rows: [
            {
              id: 42,
              client_id: 7,
              full_name: 'Riya Patel',
              email: 'riya@manav.com',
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
      // Common login lookup with duplicate phone across 2 workspaces
      return {
        rowCount: 2,
        rows: [
          {
            id: 42,
            client_id: 7,
            full_name: 'Riya Patel',
            email: 'riya@manav.com',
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
            id: 99,
            client_id: 8,
            full_name: 'Riya Patel',
            email: 'riya@manav.com',
            mobile: '919876543210',
            is_active: true,
            deleted_at: null,
            client_code: 'other',
            client_name: 'Other Shop',
            client_status: 'active',
            client_is_active: true,
            client_deleted_at: null,
          },
        ],
      };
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
        pending_delivery: q.includes('TRUE, $7'),
        pending_reset_url: q.includes('TRUE, $7') ? params[6] : null,
        delivered_at: null,
        created_at: new Date(),
      };
      tokens.push(row);
      return { rowCount: 1, rows: [row] };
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
      const now = Date.now();
      for (const t of tokens) {
        if (t.client_id === params[0] && t.pending_delivery && (new Date(t.expires_at).getTime() <= now || t.used_at)) {
          t.pending_delivery = false;
          t.pending_reset_url = null;
          expiredCount += 1;
        }
      }
      return { rowCount: expiredCount, rows: [] };
    }
    if (q.includes('SELECT t.id, t.user_id, t.phone_normalized, t.pending_reset_url')) {
      const now = Date.now();
      const rows = tokens
        .filter((t) => t.client_id === params[0] && t.pending_delivery && !t.used_at && new Date(t.expires_at).getTime() > now && t.pending_reset_url)
        .map((t) => ({ ...t, full_name: 'Riya Patel', client_name: 'Manav Services' }));
      return { rowCount: rows.length, rows };
    }
    if (q.includes('FROM password_reset_tokens t')) {
      const row = tokens.find((t) => t.token_hash === params[0]);
      if (!row) return { rowCount: 0, rows: [] };
      return {
        rowCount: 1,
        rows: [
          {
            ...row,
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

  const { server, baseUrl } = await startServer();

  try {
    // 1. Invalid phone rejected
    const badRes = await fetch(`${baseUrl}/api/v1/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'riya@manav.com', mobile: '123' }),
    });
    assert.equal(badRes.status, 400);

    // 1b. Mismatched email does NOT send WhatsApp message
    const mismatchRes = await fetch(`${baseUrl}/api/v1/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'attacker@evil.com', mobile: '9876543210', clientCode: 'manav' }),
    });
    assert.equal(mismatchRes.status, 200);
    assert.equal(sentMessages.length, 0);

    // 2. Ambiguous email+phone without clientCode returns 409 TENANT_SELECTION_REQUIRED
    const ambigRes = await fetch(`${baseUrl}/api/v1/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'riya@manav.com', mobile: '9876543210' }),
    });
    assert.equal(ambigRes.status, 409);

    // 3. Shop-scoped forgot-password sends link via client's own WhatsApp
    const okRes = await fetch(`${baseUrl}/api/v1/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ email: 'riya@manav.com', mobile: '9876543210', clientCode: 'manav' }),
    });
    assert.equal(okRes.status, 200);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].clientId, 7);
    assert.equal(sentMessages[0].toMobile, '919876543210');

    const match = sentMessages[0].text.match(/token=([a-f0-9]+)/);
    assert.ok(match, 'Reset URL should contain token');
    const rawToken = match[1];

    // 4. Cooldown blocks duplicate WhatsApp send within 2 minutes
    const coolRes = await fetch(`${baseUrl}/api/v1/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'riya@manav.com', mobile: '9876543210', clientCode: 'manav' }),
    });
    assert.equal(coolRes.status, 200);
    assert.equal(sentMessages.length, 1);

    // 5. Complete password reset updates only user 42 in client 7 and revokes sessions
    const resetRes = await fetch(`${baseUrl}/api/v1/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: rawToken,
        newPassword: 'NewPassword123!',
        confirmPassword: 'NewPassword123!',
      }),
    });
    assert.equal(resetRes.status, 200);
    assert.deepEqual(updatedPasswords, [{ userId: 42, clientId: 7 }]);
    assert.equal(revokedSessions.length, 1);

    // 6. Reusing the same token is rejected
    const reuseRes = await fetch(`${baseUrl}/api/v1/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: rawToken,
        newPassword: 'AnotherPassword123!',
        confirmPassword: 'AnotherPassword123!',
      }),
    });
    assert.equal(reuseRes.status, 400);
  } finally {
    pool.query = origQuery;
    pool.connect = origConnect;
    whatsappProvider.sendText = origSendText;
    await new Promise((resolve) => server.close(resolve));
  }
});

test('queues pending reset link when WhatsApp is offline, flushes on connect, and drops expired links', async () => {
  const origQuery = pool.query.bind(pool);
  const origSendText = whatsappProvider.sendText;

  const tokens = [];
  const sentMessages = [];

  whatsappProvider.sendText = async ({ account, toMobile, text }) => {
    sentMessages.push({ clientId: account.client_id, toMobile, text });
    return { ok: true, status: 'sent', providerMessageId: 'mock-msg-2' };
  };

  pool.query = async (sql, params = []) => {
    const q = String(sql);
    if (q.includes('CREATE TABLE IF NOT EXISTS') || q.includes('ALTER TABLE')) {
      return { rowCount: 0, rows: [] };
    }
    if (q.includes('FROM password_reset_tokens') && q.includes('phone_normalized = $1')) {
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
        pending_delivery: true,
        pending_reset_url: params[6],
        delivered_at: null,
        created_at: new Date(),
      };
      tokens.push(row);
      return { rowCount: 1, rows: [row] };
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
      const now = Date.now();
      for (const t of tokens) {
        if (t.client_id === params[0] && t.pending_delivery && new Date(t.expires_at).getTime() <= now) {
          t.pending_delivery = false;
          t.pending_reset_url = null;
          expiredCount += 1;
        }
      }
      return { rowCount: expiredCount, rows: [] };
    }
    if (q.includes('SELECT t.id, t.user_id, t.phone_normalized, t.pending_reset_url')) {
      const now = Date.now();
      const rows = tokens
        .filter((t) => t.client_id === params[0] && t.pending_delivery && !t.used_at && new Date(t.expires_at).getTime() > now && t.pending_reset_url)
        .map((t) => ({ ...t, full_name: 'Riya Patel', client_name: 'Manav Services' }));
      return { rowCount: rows.length, rows };
    }
    return { rowCount: 0, rows: [] };
  };

  const { server, baseUrl } = await startServer();

  try {
    const res = await fetch(`${baseUrl}/api/v1/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ email: 'riya@manav.com', mobile: '9876543210', clientCode: 'manav' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data.queued, true);
    assert.equal(tokens.length, 1);
    assert.equal(tokens[0].pending_delivery, true);
    assert.ok(tokens[0].pending_reset_url.includes('/reset-password?token='));
    assert.equal(sentMessages.length, 0);

    // Add an already-expired pending token to confirm it is discarded, not sent
    tokens.push({
      id: 2,
      client_id: 7,
      user_id: 42,
      token_hash: 'expiredhash',
      phone_normalized: '919876543210',
      expires_at: new Date(Date.now() - 60_000),
      used_at: null,
      pending_delivery: true,
      pending_reset_url: 'http://localhost:3000/reset-password?token=expired',
      delivered_at: null,
      created_at: new Date(Date.now() - 20 * 60_000),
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
    whatsappProvider.sendText = origSendText;
    await new Promise((resolve) => server.close(resolve));
  }
});
