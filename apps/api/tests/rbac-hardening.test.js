import test from 'node:test';
import assert from 'node:assert/strict';
import { MODULE_KEYS, PERMISSIONS } from '@social-hub/shared';
import { pool } from '../src/config/db.js';
import { requirePermission } from '../src/middlewares/permission.middleware.js';
import {
  invalidateAuthContext,
  invalidateAuthContextClient,
  invalidateAuthContextUser,
  loadUserPermissions,
} from '../src/services/permissions.service.js';

function auth(role, permissions = []) {
  return { role, permissions, modules: Object.keys(MODULE_KEYS), enabledModules: Object.keys(MODULE_KEYS) };
}

async function runMw(mw, req) {
  return new Promise((resolve) => {
    mw(req, {}, (err) => resolve(err || null));
  });
}

test('loadUserPermissions: client_admin gets the full catalog minus explicit deny overrides', async (t) => {
  t.mock.method(pool, 'query', async () => ({ rows: [] }));
  const perms = await loadUserPermissions(1, 9, 'client_admin');
  assert.deepEqual([...perms.permissions].sort(), Object.values(PERMISSIONS).sort());
  assert.equal(perms.denied.length, 0);

  t.mock.method(pool, 'query', async () => ({
    rows: [{ code: PERMISSIONS.USERS_DELETE, effect: 'deny' }],
  }));
  const restricted = await loadUserPermissions(1, 9, 'client_admin');
  assert.equal(restricted.permissions.includes(PERMISSIONS.USERS_DELETE), false);
  assert.equal(restricted.permissions.includes(PERMISSIONS.CONTACTS_VIEW), true);
  assert.deepEqual(restricted.denied, [PERMISSIONS.USERS_DELETE]);
});

test('requirePermission: super_admin auto-passes and client_admin enforces permissions/deny overrides', async () => {
  const superErr = await runMw(requirePermission(PERMISSIONS.USERS_DELETE), { auth: auth('super_admin') });
  assert.equal(superErr, null, 'super_admin should pass');

  const adminAllowedErr = await runMw(requirePermission(PERMISSIONS.USERS_DELETE), {
    auth: auth('client_admin', Object.values(PERMISSIONS)),
  });
  assert.equal(adminAllowedErr, null, 'client_admin with default catalog should pass');

  const adminDeniedErr = await runMw(requirePermission(PERMISSIONS.USERS_DELETE), {
    auth: auth('client_admin', [PERMISSIONS.CONTACTS_VIEW]),
    originalUrl: '/x',
    method: 'DELETE',
  });
  assert.ok(adminDeniedErr);
  assert.equal(adminDeniedErr.statusCode, 403);
  assert.equal(adminDeniedErr.code, 'FORBIDDEN_PERMISSION');
});

test('requirePermission: staff without permission gets FORBIDDEN_PERMISSION', async () => {
  const err = await runMw(
    requirePermission(PERMISSIONS.PDF_DELIVERY_SEND),
    { auth: auth('client_staff', [PERMISSIONS.CONTACTS_VIEW]), originalUrl: '/x', method: 'POST' }
  );
  assert.ok(err);
  assert.equal(err.statusCode, 403);
  assert.equal(err.code, 'FORBIDDEN_PERMISSION');
});

test('requirePermission: staff with permission passes', async () => {
  const err = await runMw(
    requirePermission(PERMISSIONS.PDF_DELIVERY_SEND),
    { auth: auth('client_staff', [PERMISSIONS.PDF_DELIVERY_SEND]), originalUrl: '/x', method: 'POST' }
  );
  assert.equal(err, null);
});

test('requirePermission: missing auth returns 401', async () => {
  const err = await runMw(requirePermission(PERMISSIONS.USERS_VIEW), { auth: null });
  assert.ok(err);
  assert.equal(err.statusCode, 401);
});

test('cache invalidation helpers are exported', () => {
  assert.equal(typeof invalidateAuthContext, 'function');
  assert.equal(typeof invalidateAuthContextClient, 'function');
  assert.equal(typeof invalidateAuthContextUser, 'function');
});
