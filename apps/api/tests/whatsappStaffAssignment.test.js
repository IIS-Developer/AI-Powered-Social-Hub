import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { MODULE_KEYS, PERMISSIONS } from '@social-hub/shared';
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { invalidateAuthContext } from '../src/services/permissions.service.js';

async function withServer(fn) {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api/v1`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('client_staff sees assigned whatsapp_account (count 1) and its messages while unassigned accounts stay hidden', async (t) => {
  invalidateAuthContext();
  const staffToken = signAccessToken({
    sub: 20,
    actorType: 'client_user',
    clientId: 11,
    role: 'client_staff',
    sessionId: 901,
  });

  // Simulated org 11 accounts: id=51 (1234567891, assigned to user 20), id=52 (unassigned)
  const orgAccounts = [
    {
      id: 51,
      client_id: 11,
      label: 'Shoe Primary',
      phone_number: '911234567891',
      provider: 'baileys',
      status: 'connected',
      daily_cap: 250,
      messages_sent_today: 1,
      last_activity_at: null,
      is_active: true,
      created_at: new Date().toISOString(),
    },
    {
      id: 52,
      client_id: 11,
      label: 'Unassigned Line',
      phone_number: '919999999999',
      provider: 'baileys',
      status: 'connected',
      daily_cap: 250,
      messages_sent_today: 0,
      last_activity_at: null,
      is_active: true,
      created_at: new Date().toISOString(),
    },
  ];
  const assignments = new Set(['11:51:20']);
  const orgMessages = [
    { id: 1001, client_id: 11, whatsapp_account_id: 51, account_label: 'Shoe Primary', content: 'Hello from 51', status: 'sent', created_at: new Date().toISOString() },
    { id: 1002, client_id: 11, whatsapp_account_id: 52, account_label: 'Unassigned Line', content: 'Hidden from 52', status: 'sent', created_at: new Date().toISOString() },
  ];

  t.mock.method(pool, 'query', async (sql, params = []) => {
    if (sql.includes('FROM user_devices') && sql.includes('WHERE id = $1')) {
      return { rows: [{ id: 901, is_active: true, revoked_at: null }], rowCount: 1 };
    }
    if (sql.includes('FROM client_users u') && sql.includes('JOIN clients c')) {
      return {
        rows: [
          {
            id: 20,
            client_id: 11,
            full_name: 'shoe23',
            email: 'sh23@gmail.com',
            user_type: 'client_staff',
            is_active: true,
            deleted_at: null,
            client_code: 'shoe',
            client_name: 'Shoe',
            client_status: 'active',
            client_is_active: true,
            client_deleted_at: null,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('role_permissions')) {
      return { rows: [{ code: PERMISSIONS.WHATSAPP_VIEW, effect: 'allow' }], rowCount: 1 };
    }
    if (sql.includes('FROM client_modules')) {
      return {
        rows: Object.values(MODULE_KEYS).map((module_key) => ({ module_key })),
        rowCount: Object.values(MODULE_KEYS).length,
      };
    }
    if (sql.includes('FROM whatsapp_accounts wa')) {
      const [tenantId, userId] = params;
      assert.equal(Number(tenantId), 11);
      assert.equal(Number(userId), 20);
      assert.equal(sql.includes('FROM whatsapp_account_users wau'), true);
      const filtered = orgAccounts.filter(
        (a) => a.client_id === Number(tenantId) && assignments.has(`${tenantId}:${a.id}:${userId}`)
      );
      return { rows: filtered, rowCount: filtered.length };
    }
    if (sql.includes('FROM messages m') && sql.includes('JOIN whatsapp_accounts wa')) {
      const [tenantId, userId] = params;
      assert.equal(Number(tenantId), 11);
      assert.equal(Number(userId), 20);
      const filtered = orgMessages.filter(
        (m) => m.client_id === Number(tenantId) && assignments.has(`${tenantId}:${m.whatsapp_account_id}:${userId}`)
      );
      return { rows: filtered, rowCount: filtered.length };
    }
    return { rows: [], rowCount: 0 };
  });

  await withServer(async (baseUrl) => {
    const headers = { Authorization: `Bearer ${staffToken}` };

    const accRes = await fetch(`${baseUrl}/whatsapp/accounts`, { headers });
    assert.equal(accRes.status, 200);
    const accJson = await accRes.json();
    assert.equal(accJson.data.length, 1);
    assert.equal(accJson.data[0].id, 51);
    assert.equal(accJson.data[0].phone_number, '911234567891');

    const msgRes = await fetch(`${baseUrl}/whatsapp/messages`, { headers });
    assert.equal(msgRes.status, 200);
    const msgJson = await msgRes.json();
    assert.equal(msgJson.data.length, 1);
    assert.equal(msgJson.data[0].id, 1001);
  });
});
