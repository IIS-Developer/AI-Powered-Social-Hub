import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { MODULE_KEYS, PERMISSIONS } from '@social-hub/shared';
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { hashPassword } from '../src/utils/password.js';
import { requireTenant } from '../src/middlewares/tenant.middleware.js';
import { invalidateAuthContext } from '../src/services/permissions.service.js';

function makeAuthMock({ userId, clientId, clientCode, role, permissions = [] }) {
  return {
    userId,
    clientId,
    clientCode,
    role,
    permissions,
    enabledModules: Object.values(MODULE_KEYS),
  };
}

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

test('Public endpoint /auth/workspaces is removed (returns 404) so org names are never exposed', async () => {
  await withServer(async (baseUrl) => {
    const res = await fetch(`${baseUrl}/auth/workspaces`);
    assert.equal(res.status, 404);
  });
});

function mockDb(t, handler) {
  t.mock.method(pool, 'query', handler);
  t.mock.method(pool, 'connect', async () => ({
    query: (sql, params) => {
      if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(String(sql).trim())) {
        return { rows: [], rowCount: 0 };
      }
      return handler(sql, params);
    },
    release() {},
  }));
}

test('Login works with email + password only when 1 shop matches, and returns neutral 409 without org names when >1 match', async (t) => {
  const pwHash = await hashPassword('Client@12345');
  invalidateAuthContext();

  // Case 1: 1 matching active user
  mockDb(t, async (sql) => {
    if (sql.includes('FROM system_admins')) return { rows: [], rowCount: 0 };
    if (sql.includes('FROM client_users u')) {
      return {
        rows: [
          {
            id: 101,
            client_id: 10,
            full_name: 'Org A Admin',
            email: 'owner@orga.local',
            password_hash: pwHash,
            user_type: 'client_admin',
            is_active: true,
            deleted_at: null,
            client_code: 'org-a',
            client_name: 'Org A Studio',
            client_status: 'active',
            client_is_active: true,
            client_deleted_at: null,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('SELECT max_devices_per_user FROM client_limits')) {
      return { rows: [{ max_devices_per_user: 5 }], rowCount: 1 };
    }
    if (sql.includes('FROM user_devices') && sql.includes('SELECT id')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('INSERT INTO user_devices')) {
      return { rows: [{ id: 901 }], rowCount: 1 };
    }
    if (sql.includes('FROM client_modules')) {
      return { rows: [{ module_key: 'dashboard' }, { module_key: 'contacts' }], rowCount: 2 };
    }
    if (sql.includes('FROM user_permission_overrides')) {
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  });

  await withServer(async (baseUrl) => {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@orga.local', password: 'Client@12345', portal: 'client' }),
    });
    const json = await res.json();
    assert.equal(res.status, 200);
    assert.equal(json.data.user.clientId, 10);
    assert.equal(json.data.user.role, 'client_admin');
  });

  // Case 2: 2 matching shops -> neutral 409 without listing org names
  mockDb(t, async (sql) => {
    if (sql.includes('FROM system_admins')) return { rows: [], rowCount: 0 };
    if (sql.includes('FROM client_users u')) {
      return {
        rows: [
          { id: 101, client_id: 10, client_code: 'org-a', client_name: 'Secret Org A' },
          { id: 201, client_id: 20, client_code: 'org-b', client_name: 'Secret Org B' },
        ],
        rowCount: 2,
      };
    }
    return { rows: [], rowCount: 0 };
  });

  await withServer(async (baseUrl) => {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'shared@example.com', password: 'Client@12345', portal: 'client' }),
    });
    const json = await res.json();
    assert.equal(res.status, 409);
    assert.equal(json.error?.code, 'TENANT_SELECTION_REQUIRED');
    assert.equal(json.error?.message.includes('Secret Org A'), false);
    assert.equal(json.error?.message.includes('Secret Org B'), false);
  });
});

test('Spoofed x-client-id / query.clientId is ignored for client_admin and client_staff', async () => {
  for (const role of ['client_admin', 'client_staff']) {
    const req = {
      auth: makeAuthMock({ userId: 101, clientId: 10, clientCode: 'org-a', role }),
      headers: { 'x-client-id': '20' },
      query: { clientId: '20' },
      body: { clientId: 20 },
    };
    let err = null;
    await new Promise((resolve) => requireTenant(req, {}, (e) => { err = e || null; resolve(); }));
    assert.equal(err, null);
    assert.equal(req.tenantId, 10);
  }
});

test('Org A client_admin/staff blocked from /admin/*, Org B records, and cross-tenant whatsapp_account_users', async (t) => {
  invalidateAuthContext();
  const orgAToken = signAccessToken({
    sub: 101,
    actorType: 'client_user',
    clientId: 10,
    role: 'client_admin',
    sessionId: 501,
  });

  mockDb(t, async (sql, params = []) => {
    // Session check
    if (sql.includes('FROM user_devices') && sql.includes('WHERE id = $1')) {
      return { rows: [{ id: 501, is_active: true, revoked_at: null }], rowCount: 1 };
    }
    // Client user lookup in authenticate()
    if (sql.includes('FROM client_users u') && sql.includes('JOIN clients c')) {
      return {
        rows: [
          {
            id: 101,
            client_id: 10,
            full_name: 'Org A Admin',
            email: 'owner@orga.local',
            user_type: 'client_admin',
            is_active: true,
            deleted_at: null,
            client_code: 'org-a',
            client_name: 'Org A',
            client_status: 'active',
            client_is_active: true,
            client_deleted_at: null,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM user_permission_overrides')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('FROM client_modules')) {
      return {
        rows: Object.values(MODULE_KEYS).map((module_key) => ({ module_key })),
        rowCount: Object.values(MODULE_KEYS).length,
      };
    }
    // Org B WhatsApp account (id=99 belongs to client_id=20, so client_id=$2=10 returns 0 rows)
    if (sql.includes('SELECT id FROM whatsapp_accounts WHERE id = $1 AND client_id = $2')) {
      const [accId, tenantId] = params;
      if (Number(accId) === 11 && Number(tenantId) === 10) return { rows: [{ id: 11 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    }
    // Org B userId (202) check when assigning to Org A account (11)
    if (sql.includes('SELECT id FROM client_users') && sql.includes('id = ANY($2::bigint[])')) {
      return { rows: [], rowCount: 0 };
    }
    // Org B contact/campaign/template/doc queries always receive tenantId=10 -> 0 rows for Org B IDs
    return { rows: [], rowCount: 0 };
  });

  await withServer(async (baseUrl) => {
    const headers = {
      Authorization: `Bearer ${orgAToken}`,
      'Content-Type': 'application/json',
      'x-client-id': '20',
    };

    // 1. Admin routes blocked
    for (const p of ['/admin/clients', '/admin/reports', '/admin/dashboard']) {
      const r = await fetch(`${baseUrl}${p}`, { headers });
      assert.equal(r.status, 403, `${p} must return 403 for client_admin`);
    }

    // 2. Cross-tenant WhatsApp account assignment blocked (Org B account 99)
    const waAccRes = await fetch(`${baseUrl}/whatsapp/99/users`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ userIds: [101] }),
    });
    assert.equal(waAccRes.status, 404);

    // 3. Cross-tenant user assignment blocked (Org A account 11, Org B user 202)
    const waUserRes = await fetch(`${baseUrl}/whatsapp/11/users`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ userIds: [202] }),
    });
    assert.equal(waUserRes.status, 403);

    // 4. Org B contact / template / document download blocked (returns 404 for Org A)
    const contactRes = await fetch(`${baseUrl}/contacts/999`, { method: 'DELETE', headers });
    assert.equal(contactRes.status, 404);

    const tplRes = await fetch(`${baseUrl}/pdf/templates/999/file`, { headers });
    assert.equal(tplRes.status, 404);

    const docRes = await fetch(`${baseUrl}/pdf/documents/999/download`, { headers });
    assert.equal(docRes.status, 404);
  });
});

test('client_staff without reports/export/delete/send permissions receives 403 and sees only assigned WhatsApp accounts', async (t) => {
  invalidateAuthContext();
  const staffToken = signAccessToken({
    sub: 102,
    actorType: 'client_user',
    clientId: 10,
    role: 'client_staff',
    sessionId: 502,
  });

  let sawStaffFilterInWhatsappQuery = false;

  t.mock.method(pool, 'query', async (sql) => {
    if (sql.includes('FROM user_devices') && sql.includes('WHERE id = $1')) {
      return { rows: [{ id: 502, is_active: true, revoked_at: null }], rowCount: 1 };
    }
    if (sql.includes('FROM client_users u') && sql.includes('JOIN clients c')) {
      return {
        rows: [
          {
            id: 102,
            client_id: 10,
            full_name: 'Org A Staff',
            email: 'staff@orga.local',
            user_type: 'client_staff',
            is_active: true,
            deleted_at: null,
            client_code: 'org-a',
            client_name: 'Org A',
            client_status: 'active',
            client_is_active: true,
            client_deleted_at: null,
          },
        ],
        rowCount: 1,
      };
    }
    // Staff only has whatsapp:view and contacts:view
    if (sql.includes('role_permissions')) {
      return {
        rows: [
          { code: PERMISSIONS.WHATSAPP_VIEW, effect: 'allow' },
          { code: PERMISSIONS.CONTACTS_VIEW, effect: 'allow' },
        ],
        rowCount: 2,
      };
    }
    if (sql.includes('FROM client_modules')) {
      return {
        rows: Object.values(MODULE_KEYS).map((module_key) => ({ module_key })),
        rowCount: Object.values(MODULE_KEYS).length,
      };
    }
    if (sql.includes('FROM whatsapp_accounts wa')) {
      sawStaffFilterInWhatsappQuery = sql.includes('FROM whatsapp_account_users wau') && sql.includes('wa.client_id IS NOT DISTINCT FROM $1');
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  });

  await withServer(async (baseUrl) => {
    const headers = {
      Authorization: `Bearer ${staffToken}`,
      'Content-Type': 'application/json',
    };

    const rReports = await fetch(`${baseUrl}/reports/overview`, { headers });
    assert.equal(rReports.status, 403);

    // With contacts:view bundled, export is allowed (200), while import/delete remain 403
    const rExport = await fetch(`${baseUrl}/contacts/export`, { headers });
    assert.equal(rExport.status, 200);

    const rImport = await fetch(`${baseUrl}/contacts/import`, { method: 'POST', headers, body: JSON.stringify({}) });
    assert.equal(rImport.status, 403);

    const rDelete = await fetch(`${baseUrl}/contacts/1`, { method: 'DELETE', headers });
    assert.equal(rDelete.status, 403);

    const rSend = await fetch(`${baseUrl}/campaigns/1/send`, { method: 'POST', headers });
    assert.equal(rSend.status, 403);

    const rWa = await fetch(`${baseUrl}/whatsapp/accounts`, { headers });
    assert.equal(rWa.status, 200);
    assert.equal(sawStaffFilterInWhatsappQuery, true);
  });
});
