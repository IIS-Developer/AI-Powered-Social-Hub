import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { invalidateAuthContext } from '../src/services/permissions.service.js';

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

function makeFakeDays(n) {
  const rows = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    const d = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
    rows.push({ day: d });
  }
  return rows;
}

test('GET /api/v1/reports/charts enforces tenant isolation, staff module scoping, and date ranges', async (t) => {
  invalidateAuthContext();
  const { server, baseUrl } = await startServer();
  t.after(() => new Promise((r) => server.close(r)));

  const seenTenantIds = [];
  t.mock.method(pool, 'query', async (sql, params = []) => {
    const q = String(sql);
    if (q.includes('FROM user_devices')) {
      return { rowCount: 1, rows: [{ id: params[0], is_active: true }] };
    }
    if (q.includes('FROM client_users')) {
      const uid = Number(params[0]);
      const isStaff = uid === 20;
      return {
        rowCount: 1,
        rows: [{
          id: uid,
          client_id: 11,
          full_name: isStaff ? 'Staff' : 'Admin',
          email: isStaff ? 'staff@test.com' : 'admin@test.com',
          user_type: isStaff ? 'client_staff' : 'client_admin',
          is_active: true,
          client_status: 'active',
          client_is_active: true,
          client_code: 'demo',
          client_name: 'Demo',
        }],
      };
    }
    if (q.includes('FROM client_modules')) {
      return {
        rowCount: 6,
        rows: [
          { module_key: 'dashboard' },
          { module_key: 'contacts' },
          { module_key: 'campaigns' },
          { module_key: 'whatsapp' },
          { module_key: 'pdf_generation' },
          { module_key: 'pdf_delivery' },
        ],
      };
    }
    if (q.includes('FROM user_permission_overrides') || q.includes('FROM role_permissions')) {
      return {
        rowCount: 2,
        rows: [
          { code: 'dashboard:view', effect: 'allow' },
          { code: 'contacts:view', effect: 'allow' },
        ],
      };
    }
    if (q.includes('generate_series')) {
      return { rowCount: Number(params[0]), rows: makeFakeDays(Number(params[0])) };
    }
    if (params[0] === 11) seenTenantIds.push(11);
    if (q.includes('FROM client_limits')) {
      return {
        rowCount: 1,
        rows: [{ max_users: 10, max_whatsapp_accounts: 2, max_monthly_messages: 1000, max_monthly_pdfs: 500, max_storage_mb: 100, users_used: 2, wa_used: 1, messages_used: 50, pdfs_used: 10, storage_bytes: 1024 }],
      };
    }
    return { rowCount: 0, rows: [] };
  });

  const adminToken = signAccessToken({
    sub: 10,
    actorType: 'client_user',
    role: 'client_admin',
    clientId: 11,
    sessionId: 901,
  });

  // 1. Date range 7 days
  const r7 = await fetch(`${baseUrl}/api/v1/reports/charts?days=7`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(r7.status, 200);
  const j7 = await r7.json();
  assert.equal(j7.data.days, 7);
  assert.equal(j7.data.labels.length, 7);
  assert.equal(j7.data.messagesPerDay.sent.length, 7);
  assert.ok(seenTenantIds.length > 0);

  // 2. Invalid days falls back to 30
  const rInv = await fetch(`${baseUrl}/api/v1/reports/charts?days=15`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(rInv.status, 200);
  const jInv = await rInv.json();
  assert.equal(jInv.data.days, 30);
  assert.equal(jInv.data.labels.length, 30);

  // 3. Staff with only contacts:view should not see campaigns/whatsapp/quotaUsage
  const staffToken = signAccessToken({
    sub: 20,
    actorType: 'client_user',
    role: 'client_staff',
    clientId: 11,
    sessionId: 902,
  });
  const rStaff = await fetch(`${baseUrl}/api/v1/reports/charts?days=30`, {
    headers: { Authorization: `Bearer ${staffToken}` },
  });
  assert.equal(rStaff.status, 200);
  const jStaff = await rStaff.json();
  assert.ok(Array.isArray(jStaff.data.contactsPerDay), 'contactsPerDay should be present');
  assert.equal(jStaff.data.messagesPerDay, undefined, 'messagesPerDay must be omitted for staff without campaigns:view');
  assert.equal(jStaff.data.pdfsPerDay, undefined, 'pdfsPerDay must be omitted for staff without pdf_generation:view');
  assert.equal(jStaff.data.quotaUsage, undefined, 'quotaUsage must be omitted for staff');

  // 4. Non-super-admin cannot access /admin/charts
  const rForbidden = await fetch(`${baseUrl}/api/v1/admin/charts?days=30`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(rForbidden.status, 403);
});

test('GET /api/v1/admin/charts returns platform series for super_admin', async (t) => {
  invalidateAuthContext();
  const { server, baseUrl } = await startServer();
  t.after(() => new Promise((r) => server.close(r)));

  t.mock.method(pool, 'query', async (sql, params = []) => {
    const q = String(sql);
    if (q.includes('FROM user_devices')) {
      return { rowCount: 1, rows: [{ id: params[0], is_active: true }] };
    }
    if (q.includes('FROM system_admins')) {
      return { rowCount: 1, rows: [{ id: 1, full_name: 'Super Admin', email: 'admin@local.test', is_active: true }] };
    }
    if (q.includes('generate_series')) {
      return { rowCount: Number(params[0]), rows: makeFakeDays(Number(params[0])) };
    }
    if (q.includes('FROM file_storage')) {
      return { rowCount: 1, rows: [{ storage_bytes: 2048 }] };
    }
    return { rowCount: 0, rows: [] };
  });

  const saToken = signAccessToken({
    sub: 1,
    actorType: 'super_admin',
    role: 'super_admin',
    clientId: null,
    sessionId: 903,
  });

  const res = await fetch(`${baseUrl}/api/v1/admin/charts?days=90`, {
    headers: { Authorization: `Bearer ${saToken}` },
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.data.days, 90);
  assert.equal(json.data.labels.length, 90);
  assert.ok(Array.isArray(json.data.clientsByStatus));
  assert.ok(Array.isArray(json.data.platformMessagesPerDay.sent));
});
