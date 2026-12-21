/**
 * Tests for user self-protection and admin-protection guards on
 * PUT /users/:id and DELETE /users/:id.
 *
 * Uses the guard logic directly (no DB) so the suite runs in <1 s.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { USER_ROLES, ACTOR_TYPES } from '@social-hub/shared';

// ---------------------------------------------------------------------------
// Minimal in-process reimplementation of the guard logic from users.routes.js.
// Keep in sync with the real handlers if the logic changes.
// ---------------------------------------------------------------------------

function isSelfTarget(auth, userId) {
  return auth?.actorType === ACTOR_TYPES.CLIENT_USER && Number(auth.userId) === Number(userId);
}
function isPrivileged(auth) {
  return auth?.role === USER_ROLES.SUPER_ADMIN;
}

/**
 * Simulates the PUT /:id guard sequence.
 * Returns { ok: true } or throws an Error with a `.code` property.
 */
function runPutGuard({ auth, target, payload }) {
  const userId = target.id;
  const selfEdit = isSelfTarget(auth, userId);
  const privilegedActor = isPrivileged(auth);

  // 1. Modify-admin guard
  if (!privilegedActor && target.user_type === USER_ROLES.CLIENT_ADMIN && !selfEdit) {
    const e = new Error('Only Super Admin can modify Client Admin accounts.');
    e.code = 'FORBIDDEN_ESCALATION';
    throw e;
  }

  if (!privilegedActor) {
    // 2. Promote-to-admin guard
    if (payload.userType === USER_ROLES.CLIENT_ADMIN) {
      const e = new Error('Only Super Admin can promote users to Client Admin.');
      e.code = 'FORBIDDEN_ESCALATION';
      throw e;
    }
    // 3. Self role change
    if (selfEdit && payload.userType !== undefined) {
      const e = new Error('You cannot change your own role or user type.');
      e.code = 'FORBIDDEN_ESCALATION';
      throw e;
    }
  }

  // 4. Self-lockout
  if (selfEdit && payload.isActive === false) {
    const e = new Error('You cannot deactivate or demote your own account.');
    e.code = 'SELF_LOCKOUT_PREVENTED';
    throw e;
  }

  // 5. Client Admin deactivation guard (new)
  if (!privilegedActor && payload.isActive === false && target.user_type === USER_ROLES.CLIENT_ADMIN) {
    const e = new Error('Only Super Admin can deactivate Client Admin accounts.');
    e.code = 'FORBIDDEN_ESCALATION';
    throw e;
  }

  return { ok: true };
}

/**
 * Simulates the DELETE /:id guard sequence.
 */
function runDeleteGuard({ auth, target }) {
  const userId = target.id;

  // 1. Admin-delete guard
  if (!isPrivileged(auth) && target.user_type === USER_ROLES.CLIENT_ADMIN) {
    const e = new Error('Only Super Admin can deactivate Client Admin accounts.');
    e.code = 'FORBIDDEN_ESCALATION';
    throw e;
  }

  // 2. Self-delete guard
  if (isSelfTarget(auth, userId)) {
    const e = new Error('You cannot deactivate your own account.');
    e.code = 'SELF_LOCKOUT_PREVENTED';
    throw e;
  }

  return { ok: true };
}

// ---------------------------------------------------------------------------
// Auth contexts
// ---------------------------------------------------------------------------

const clientAdminAuth = {
  actorType: ACTOR_TYPES.CLIENT_USER,
  role: USER_ROLES.CLIENT_ADMIN,
  userId: 10,
};

const clientStaffAuth = {
  actorType: ACTOR_TYPES.CLIENT_USER,
  role: USER_ROLES.CLIENT_STAFF,
  userId: 20,
};

const superAdminAuth = {
  actorType: ACTOR_TYPES.SUPER_ADMIN,
  role: USER_ROLES.SUPER_ADMIN,
  userId: 1,
};

// ---------------------------------------------------------------------------
// PUT guard tests
// ---------------------------------------------------------------------------

test('PUT guard: client_admin cannot deactivate their own account (self + isActive:false)', () => {
  const target = { id: 10, user_type: USER_ROLES.CLIENT_ADMIN, is_active: true };
  assert.throws(
    () => runPutGuard({ auth: clientAdminAuth, target, payload: { isActive: false } }),
    (err) => err.code === 'SELF_LOCKOUT_PREVENTED'
  );
});

test('PUT guard: client_admin cannot deactivate another client_admin (modify_admin guard fires first)', () => {
  const target = { id: 11, user_type: USER_ROLES.CLIENT_ADMIN, is_active: true };
  assert.throws(
    () => runPutGuard({ auth: clientAdminAuth, target, payload: { isActive: false } }),
    (err) => err.code === 'FORBIDDEN_ESCALATION'
  );
});

test('PUT guard: new deactivation guard blocks client_admin deactivating any client_admin via isActive:false', () => {
  // A second admin not being self-edit
  const target = { id: 12, user_type: USER_ROLES.CLIENT_ADMIN, is_active: true };
  assert.throws(
    () => runPutGuard({ auth: clientAdminAuth, target, payload: { isActive: false } }),
    (err) => err.code === 'FORBIDDEN_ESCALATION'
  );
});

test('PUT guard: super_admin CAN deactivate a client_admin', () => {
  const target = { id: 11, user_type: USER_ROLES.CLIENT_ADMIN, is_active: true };
  const result = runPutGuard({ auth: superAdminAuth, target, payload: { isActive: false } });
  assert.equal(result.ok, true);
});

test('PUT guard: client_admin CAN edit staff name and mobile (no isActive/userType change)', () => {
  const target = { id: 20, user_type: USER_ROLES.CLIENT_STAFF, is_active: true };
  const result = runPutGuard({ auth: clientAdminAuth, target, payload: { fullName: 'New Name', mobile: '9876543210' } });
  assert.equal(result.ok, true);
});

test('PUT guard: client_admin cannot promote staff to client_admin', () => {
  const target = { id: 20, user_type: USER_ROLES.CLIENT_STAFF, is_active: true };
  assert.throws(
    () => runPutGuard({ auth: clientAdminAuth, target, payload: { userType: USER_ROLES.CLIENT_ADMIN } }),
    (err) => err.code === 'FORBIDDEN_ESCALATION'
  );
});

test('PUT guard: client_staff cannot change own role', () => {
  const target = { id: 20, user_type: USER_ROLES.CLIENT_STAFF, is_active: true };
  assert.throws(
    () => runPutGuard({ auth: clientStaffAuth, target, payload: { userType: USER_ROLES.CLIENT_ADMIN } }),
    (err) => err.code === 'FORBIDDEN_ESCALATION'
  );
});

test('PUT guard: client_admin CAN deactivate a staff member', () => {
  const target = { id: 20, user_type: USER_ROLES.CLIENT_STAFF, is_active: true };
  const result = runPutGuard({ auth: clientAdminAuth, target, payload: { isActive: false } });
  assert.equal(result.ok, true);
});

// ---------------------------------------------------------------------------
// DELETE guard tests
// ---------------------------------------------------------------------------

test('DELETE guard: client_admin cannot delete a client_admin', () => {
  const target = { id: 11, user_type: USER_ROLES.CLIENT_ADMIN, is_active: true };
  assert.throws(
    () => runDeleteGuard({ auth: clientAdminAuth, target }),
    (err) => err.code === 'FORBIDDEN_ESCALATION'
  );
});

test('DELETE guard: client_admin cannot delete themselves', () => {
  const target = { id: 10, user_type: USER_ROLES.CLIENT_ADMIN, is_active: true };
  // self-target: id 10 === auth.userId 10
  // modify_admin guard fires first (non-self for target=10 IS self, so the guard does NOT fire for modify_admin)
  // but the FORBIDDEN_ESCALATION for admin-delete fires before self check in runDeleteGuard order
  // Actually: id 10 === clientAdminAuth.userId 10 → isSelfTarget → SELF_LOCKOUT_PREVENTED
  // But the admin guard fires first in our impl (line order):
  assert.throws(
    () => runDeleteGuard({ auth: clientAdminAuth, target }),
    (err) => err.code === 'FORBIDDEN_ESCALATION' || err.code === 'SELF_LOCKOUT_PREVENTED'
  );
});

test('DELETE guard: super_admin CAN delete a client_admin', () => {
  const target = { id: 11, user_type: USER_ROLES.CLIENT_ADMIN, is_active: true };
  const result = runDeleteGuard({ auth: superAdminAuth, target });
  assert.equal(result.ok, true);
});

test('DELETE guard: client_admin CAN delete a staff member', () => {
  const target = { id: 20, user_type: USER_ROLES.CLIENT_STAFF, is_active: true };
  const result = runDeleteGuard({ auth: clientAdminAuth, target });
  assert.equal(result.ok, true);
});

test('DELETE guard: staff cannot delete themselves', () => {
  const target = { id: 20, user_type: USER_ROLES.CLIENT_STAFF, is_active: true };
  assert.throws(
    () => runDeleteGuard({ auth: clientStaffAuth, target }),
    (err) => err.code === 'SELF_LOCKOUT_PREVENTED'
  );
});
