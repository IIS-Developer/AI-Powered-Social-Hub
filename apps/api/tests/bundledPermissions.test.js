import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { MODULE_KEYS, PERMISSIONS, normalizeBundledPermissions } from '@social-hub/shared';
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

test('normalizeBundledPermissions: 4-column bundles expand cleanly and enforce parent-child View', () => {
  const contactsView = normalizeBundledPermissions([PERMISSIONS.CONTACTS_VIEW]);
  assert.deepEqual(contactsView.sort(), [PERMISSIONS.CONTACTS_EXPORT, PERMISSIONS.CONTACTS_VIEW].sort());

  const contactsAdd = normalizeBundledPermissions([PERMISSIONS.CONTACTS_ADD]);
  assert.deepEqual(
    contactsAdd.sort(),
    [
      PERMISSIONS.CONTACTS_ADD,
      PERMISSIONS.CONTACTS_EXPORT,
      PERMISSIONS.CONTACTS_IMPORT,
      PERMISSIONS.CONTACTS_VIEW,
    ].sort()
  );

  const campaignsAdd = normalizeBundledPermissions([PERMISSIONS.CAMPAIGNS_ADD]);
  assert.deepEqual(
    campaignsAdd.sort(),
    [PERMISSIONS.CAMPAIGNS_ADD, PERMISSIONS.CAMPAIGNS_SEND, PERMISSIONS.CAMPAIGNS_VIEW].sort()
  );

  const pdfAdd = normalizeBundledPermissions([PERMISSIONS.PDF_TEMPLATES_ADD]);
  assert.deepEqual(
    pdfAdd.sort(),
    [
      PERMISSIONS.PDF_DELIVERY_SEND,
      PERMISSIONS.PDF_DELIVERY_VIEW,
      PERMISSIONS.PDF_GENERATION_ADD,
      PERMISSIONS.PDF_GENERATION_EXPORT,
      PERMISSIONS.PDF_GENERATION_VIEW,
      PERMISSIONS.PDF_TEMPLATES_ADD,
      PERMISSIONS.PDF_TEMPLATES_VIEW,
    ].sort()
  );

  // Empty/unchecked view leaves zero permissions
  assert.deepEqual(normalizeBundledPermissions([]), []);
});

test('client_staff blocked from /users, WhatsApp mutations, and unpermitted import; allowed on /config/fields with pdf_templates:view', async (t) => {
  invalidateAuthContext();
  const staffToken = signAccessToken({
    sub: 301,
    actorType: 'client_user',
    clientId: 10,
    role: 'client_staff',
    sessionId: 801,
  });

  t.mock.method(pool, 'query', async (sql) => {
    if (sql.includes('FROM user_devices') && sql.includes('WHERE id = $1')) {
      return { rows: [{ id: 801, is_active: true, revoked_at: null }], rowCount: 1 };
    }
    if (sql.includes('FROM client_users u') && sql.includes('JOIN clients c')) {
      return {
        rows: [
          {
            id: 301,
            client_id: 10,
            full_name: 'Staff Operator',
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
    if (sql.includes('role_permissions')) {
      return {
        rows: [
          { code: PERMISSIONS.CONTACTS_VIEW, effect: 'allow' },
          { code: PERMISSIONS.PDF_TEMPLATES_VIEW, effect: 'allow' },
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
    if (sql.includes('FROM custom_fields cf')) {
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  });

  await withServer(async (baseUrl) => {
    const headers = {
      Authorization: `Bearer ${staffToken}`,
      'Content-Type': 'application/json',
    };

    // Blocked from Team & Permissions
    assert.equal((await fetch(`${baseUrl}/users`, { headers })).status, 403);

    // Blocked from WhatsApp linking/QR/logout/delete/assignment
    assert.equal(
      (await fetch(`${baseUrl}/whatsapp/connect`, { method: 'POST', headers, body: JSON.stringify({ label: 'X' }) })).status,
      403
    );
    assert.equal((await fetch(`${baseUrl}/whatsapp/1/qr`, { headers })).status, 403);
    assert.equal((await fetch(`${baseUrl}/whatsapp/1/disconnect`, { method: 'POST', headers })).status, 403);
    assert.equal((await fetch(`${baseUrl}/whatsapp/1`, { method: 'DELETE', headers })).status, 403);
    assert.equal(
      (await fetch(`${baseUrl}/whatsapp/1/users`, { method: 'PUT', headers, body: JSON.stringify({ userIds: [301] }) })).status,
      403
    );

    // Blocked from contacts import when only contacts:view is granted
    assert.equal(
      (await fetch(`${baseUrl}/contacts/import`, { method: 'POST', headers, body: JSON.stringify({}) })).status,
      403
    );

    // Allowed to read custom fields when pdf_templates:view is granted (no surprise 403 in Template Studio)
    assert.equal((await fetch(`${baseUrl}/config/fields`, { headers })).status, 200);
  });
});
