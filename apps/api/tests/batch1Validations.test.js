import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ACTOR_TYPES, MODULE_KEYS, PERMISSIONS } from '@social-hub/shared';
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { errorHandler } from '../src/middlewares/error.middleware.js';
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

function mockAuthQueries(sql, { role = 'client_admin', permissions = Object.values(PERMISSIONS) } = {}) {
  if (sql.includes('FROM user_devices')) {
    return { rows: [{ id: 1, is_active: true, revoked_at: null, replaced_by_newer: false }], rowCount: 1 };
  }
  if (sql.includes('FROM system_admins')) {
    return { rows: [{ id: 1, full_name: 'Super Admin', email: 'super@test.local', is_active: true }], rowCount: 1 };
  }
  if (sql.includes('FROM client_users u')) {
    return {
      rows: [
        {
          id: 10,
          client_id: 1,
          full_name: 'Client Admin',
          email: 'admin@test.local',
          user_type: role,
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
  if (sql.includes('FROM client_modules')) {
    return { rows: Object.values(MODULE_KEYS).map((module_key) => ({ module_key })), rowCount: 8 };
  }
  if (sql.includes('FROM user_roles ur') || sql.includes('FROM permissions p')) {
    return { rows: permissions.map((code) => ({ code })), rowCount: permissions.length };
  }
  if (sql.includes('FROM client_limits')) {
    return { rows: [{ max_allowed: 50, max_users: 50, max_whatsapp_accounts: 10 }], rowCount: 1 };
  }
  if (sql.includes('COUNT(*)::int AS total FROM client_users')) {
    return { rows: [{ total: 1 }], rowCount: 1 };
  }
  return null;
}

test('errorHandler maps PostgreSQL 23505 constraint violations to 409 ALREADY_REGISTERED without leaking constraint names', () => {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    getHeader(k) { return this.headers[k]; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
  errorHandler(
    { code: '23505', constraint: 'clients_client_code_key', detail: 'Key (client_code)=(shoe) already exists.' },
    {},
    res,
    () => {}
  );
  assert.equal(res.statusCode, 409);
  assert.equal(res.body?.error?.code, 'ALREADY_REGISTERED');
  assert.equal(res.body?.error?.field, 'slug');
  assert.equal(String(res.body?.error?.message || '').includes('clients_client_code_key'), false);
});

test('Duplicate registration returns 409 ALREADY_REGISTERED with { field, message } across modules', async (t) => {
  invalidateAuthContext();
  const superToken = signAccessToken({ sub: 1, actorType: ACTOR_TYPES.SUPER_ADMIN, role: 'super_admin', sessionId: 1 });
  const clientToken = signAccessToken({ sub: 10, actorType: ACTOR_TYPES.CLIENT_USER, role: 'client_admin', clientId: 1, sessionId: 2 });

  t.mock.method(pool, 'query', async (sql) => {
    const authRes = mockAuthQueries(sql);
    if (authRes) return authRes;

    // Duplicate client slug
    if (sql.includes('FROM clients WHERE LOWER(client_code)')) {
      return { rows: [{ id: 99 }], rowCount: 1 };
    }
    // Duplicate user email
    if (sql.includes('FROM client_users WHERE client_id = $1 AND LOWER(email)')) {
      return { rows: [{ id: 55 }], rowCount: 1 };
    }
    // Duplicate contact mobile
    if (sql.includes('SELECT * FROM contacts WHERE id = $1')) {
      return { rows: [{ id: 7, client_id: 1, mobile_number: '919876543210', updated_at: new Date().toISOString() }], rowCount: 1 };
    }
    if (sql.includes('FROM contacts WHERE client_id = $1 AND mobile_number = $2')) {
      return { rows: [{ id: 8 }], rowCount: 1 };
    }
    // Duplicate custom field key
    if (sql.includes('FROM custom_fields WHERE client_id = $1 AND LOWER(field_key)')) {
      return { rows: [{ id: 12 }], rowCount: 1 };
    }
    // Duplicate message template name
    if (sql.includes('FROM message_templates') && sql.includes('LOWER(name)')) {
      return { rows: [{ id: 21 }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  t.mock.method(pool, 'connect', async () => ({
    query: async (sql) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (sql.includes('SELECT * FROM contacts WHERE id = $1')) {
        return { rows: [{ id: 7, client_id: 1, mobile_number: '919876543210', updated_at: new Date().toISOString() }], rowCount: 1 };
      }
      if (sql.includes('FROM contacts WHERE client_id = $1 AND mobile_number = $2')) {
        return { rows: [{ id: 8 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => {},
  }));

  await withServer(async (baseUrl) => {
    // 1. Clients duplicate slug
    const cRes = await fetch(`${baseUrl}/admin/clients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
      body: JSON.stringify({ name: 'Shoe Shop', slug: 'shoe' }),
    });
    assert.equal(cRes.status, 409);
    const cJson = await cRes.json();
    assert.equal(cJson.error.code, 'ALREADY_REGISTERED');
    assert.equal(cJson.error.field, 'slug');

    // 2. Users duplicate email
    const uRes = await fetch(`${baseUrl}/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${clientToken}` },
      body: JSON.stringify({ fullName: 'Staff One', email: 'dup@test.local', username: 'staff.one.dup', mobile: '919876543210', password: 'Password123!', userType: 'client_staff' }),
    });
    assert.equal(uRes.status, 409);
    const uJson = await uRes.json();
    assert.equal(uJson.error.code, 'ALREADY_REGISTERED');
    assert.equal(uJson.error.field, 'email');

    // 3. Contacts duplicate mobileNumber on PUT
    const ctRes = await fetch(`${baseUrl}/contacts/7`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${clientToken}` },
      body: JSON.stringify({ mobileNumber: '9876500000' }),
    });
    assert.equal(ctRes.status, 409);
    const ctJson = await ctRes.json();
    assert.equal(ctJson.error.code, 'ALREADY_REGISTERED');
    assert.equal(ctJson.error.field, 'mobileNumber');

    // 4. Custom fields duplicate fieldKey
    const fRes = await fetch(`${baseUrl}/config/fields`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${clientToken}` },
      body: JSON.stringify({ fieldKey: 'booth_no', label: 'Booth No', fieldType: 'text' }),
    });
    assert.equal(fRes.status, 409);
    const fJson = await fRes.json();
    assert.equal(fJson.error.code, 'ALREADY_REGISTERED');
    assert.equal(fJson.error.field, 'fieldKey');

    // 5. Message templates duplicate name
    const tRes = await fetch(`${baseUrl}/message-templates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${clientToken}` },
      body: JSON.stringify({ name: 'Welcome', body: 'Hello {{name}}' }),
    });
    assert.equal(tRes.status, 409);
    const tJson = await tRes.json();
    assert.equal(tJson.error.code, 'ALREADY_REGISTERED');
    assert.equal(tJson.error.field, 'name');
  });
});

test('WhatsApp GET /accounts preserves phone_number when account status is disconnected', async (t) => {
  invalidateAuthContext();
  const clientToken = signAccessToken({ sub: 10, actorType: ACTOR_TYPES.CLIENT_USER, role: 'client_admin', clientId: 1, sessionId: 2 });

  t.mock.method(pool, 'query', async (sql) => {
    const authRes = mockAuthQueries(sql);
    if (authRes) return authRes;
    if (sql.includes('FROM whatsapp_accounts wa')) {
      return {
        rows: [
          {
            id: 5,
            client_id: 1,
            label: 'Main Shop Number',
            phone_number: '919876543210',
            provider: 'baileys',
            status: 'disconnected',
            daily_cap: 1000,
            messages_sent_today: 12,
            last_activity_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  });

  await withServer(async (baseUrl) => {
    const res = await fetch(`${baseUrl}/whatsapp/accounts`, {
      headers: { Authorization: `Bearer ${clientToken}` },
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.data[0].status, 'disconnected');
    assert.equal(json.data[0].phone_number, '919876543210');
  });
});
