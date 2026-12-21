import test from 'node:test';
import assert from 'node:assert/strict';
import { MODULE_KEYS, PERMISSIONS, USER_ROLES } from '@social-hub/shared';
import { pool } from '../src/config/db.js';
import { requireTenant } from '../src/middlewares/tenant.middleware.js';
import { requireModule, requirePermission } from '../src/middlewares/permission.middleware.js';
import { AppError } from '../src/utils/appError.js';

function runMiddleware(mw, req) {
  return new Promise((resolve) => {
    mw(req, {}, (err) => resolve(err || null));
  });
}

test('Hierarchy & permissions: client_staff denied without permission and allowed when granted', async () => {
  const staffReqDenied = {
    auth: {
      role: USER_ROLES.CLIENT_STAFF,
      actorType: 'client_user',
      clientId: 2,
      userId: 10,
      permissions: [PERMISSIONS.CONTACTS_VIEW],
      enabledModules: [MODULE_KEYS.CONTACTS, MODULE_KEYS.USERS],
    },
    originalUrl: '/api/v1/contacts/import',
    method: 'POST',
    get: () => null,
  };

  const deniedErr = await runMiddleware(requirePermission(PERMISSIONS.CONTACTS_IMPORT), staffReqDenied);
  assert.ok(deniedErr instanceof AppError);
  assert.equal(deniedErr.statusCode, 403);
  assert.equal(deniedErr.code, 'FORBIDDEN_PERMISSION');

  const staffReqAllowed = {
    ...staffReqDenied,
    auth: {
      ...staffReqDenied.auth,
      permissions: [PERMISSIONS.CONTACTS_VIEW, PERMISSIONS.CONTACTS_IMPORT],
    },
  };
  const allowedErr = await runMiddleware(requirePermission(PERMISSIONS.CONTACTS_IMPORT), staffReqAllowed);
  assert.equal(allowedErr, null);
});

test('Tenant isolation: client_admin cannot cross tenants via x-client-id or body', async () => {
  const req = {
    auth: {
      role: USER_ROLES.CLIENT_ADMIN,
      actorType: 'client_user',
      clientId: 2,
      userId: 5,
    },
    headers: { 'x-client-id': '99' },
    query: { clientId: '99' },
    body: { clientId: 99 },
  };

  const err = await runMiddleware(requireTenant, req);
  assert.equal(err, null);
  assert.equal(req.tenantId, 2);
});

test('Super Admin can target any client via x-client-id and retains permission/module authority', async (t) => {
  t.mock.method(pool, 'query', async () => ({ rowCount: 1, rows: [{ id: 7 }] }));
  const req = {
    auth: {
      role: USER_ROLES.SUPER_ADMIN,
      actorType: 'system_admin',
      clientId: null,
      userId: 1,
      permissions: [],
      enabledModules: [],
    },
    headers: { 'x-client-id': '7' },
    query: {},
    body: {},
    originalUrl: '/api/v1/users/12/permissions',
    method: 'PUT',
    get: () => null,
  };

  assert.equal(await runMiddleware(requireTenant, req), null);
  assert.equal(req.tenantId, 7);
  assert.equal(await runMiddleware(requireModule(MODULE_KEYS.USERS), req), null);
  assert.equal(await runMiddleware(requirePermission(PERMISSIONS.USERS_EDIT), req), null);
});
