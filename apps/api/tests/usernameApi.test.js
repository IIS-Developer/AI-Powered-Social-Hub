import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ACTOR_TYPES, USER_ROLES } from '@social-hub/shared';
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { signAccessToken } from '../src/utils/jwt.js';

function startServer() {
  const app = createApp();
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}/api/v1` });
    });
  });
}

test('username APIs enforce global uniqueness (including deactivated), reserved/invalid 400, check-username privacy, and audit edits', async () => {
  const origQuery = pool.query.bind(pool);
  const origConnect = pool.connect.bind(pool);

  const usersDb = [
    { id: 10, client_id: 1, full_name: 'Admin One', email: 'a1@c1.com', username: 'alpha.admin', mobile: '919876543210', user_type: 'client_admin', is_active: true, deleted_at: null, updated_at: '2026-01-01T00:00:00.000Z' },
    { id: 11, client_id: 2, full_name: 'Deactivated Two', email: 'd2@c2.com', username: 'taken.inactive', mobile: '919876543211', user_type: 'client_staff', is_active: false, deleted_at: '2026-01-02T00:00:00.000Z', updated_at: '2026-01-02T00:00:00.000Z' },
    { id: 12, client_id: 1, full_name: 'Staff One', email: 's1@c1.com', username: 'staff.one', mobile: '919876543212', user_type: 'client_staff', is_active: true, deleted_at: null, updated_at: '2026-01-01T00:00:00.000Z' },
  ];
  const auditLogs = [];

  const handleSql = async (sql, params = []) => {
    const q = String(sql);
    if (q.includes('FROM user_devices')) {
      return { rowCount: 1, rows: [{ id: 1, is_active: true, revoked_at: null, replaced_by_newer: false }] };
    }
    if (q.includes('FROM information_schema.columns')) {
      return { rowCount: 1, rows: [{ has_col: true, has_idx: true }] };
    }
    if (q.includes('FROM client_users u') && q.includes('JOIN clients c')) {
      const uid = Number(params[0]);
      const u = usersDb.find((r) => r.id === uid) || usersDb[0];
      return {
        rowCount: 1,
        rows: [{ ...u, client_code: 'c1', client_name: 'Client 1', client_status: 'active', client_is_active: true, client_deleted_at: null }],
      };
    }
    if (q.includes('FROM client_modules')) {
      return { rowCount: 1, rows: [{ module_key: 'users' }] };
    }
    if (q.includes('SELECT id, username, user_type, is_active, updated_at FROM client_users')) {
      const u = usersDb.find((r) => r.id === Number(params[0]) && r.client_id === Number(params[1]) && !r.deleted_at);
      return u ? { rowCount: 1, rows: [{ ...u }] } : { rowCount: 0, rows: [] };
    }
    if (q.includes('SELECT 1 FROM client_users WHERE LOWER(username) = LOWER($1) AND id <> $2')) {
      const hit = usersDb.find((r) => r.username.toLowerCase() === String(params[0]).toLowerCase() && r.id !== Number(params[1]));
      return hit ? { rowCount: 1, rows: [{ '?column?': 1 }] } : { rowCount: 0, rows: [] };
    }
    if (q.includes('SELECT 1 FROM client_users') && q.includes('NOT (id = $2 AND client_id = $3)')) {
      const hit = usersDb.find((r) => r.username.toLowerCase() === String(params[0]).toLowerCase() && !(r.id === Number(params[1]) && r.client_id === Number(params[2])));
      return hit ? { rowCount: 1, rows: [{ '?column?': 1 }] } : { rowCount: 0, rows: [] };
    }
    if (q.includes('SELECT 1 FROM client_users WHERE LOWER(username) = LOWER($1)')) {
      const hit = usersDb.find((r) => r.username.toLowerCase() === String(params[0]).toLowerCase());
      return hit ? { rowCount: 1, rows: [{ '?column?': 1 }] } : { rowCount: 0, rows: [] };
    }
    if (q.includes('FROM client_limits')) {
      return { rowCount: 1, rows: [{ max_users: 20, max_allowed: 20 }] };
    }
    if (q.includes('SELECT COUNT(*)::int')) {
      return { rowCount: 1, rows: [{ total: 2, c: 2 }] };
    }
    if (q.includes('UPDATE client_users') && q.includes('username = COALESCE($2, username)')) {
      const u = usersDb.find((r) => r.id === Number(params[5]));
      if (params[1]) u.username = params[1];
      return { rowCount: 1, rows: [u] };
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

  const { server, baseUrl } = await startServer();

  try {
    const adminTok = signAccessToken({ sub: 10, actorType: ACTOR_TYPES.CLIENT_USER, clientId: 1, role: USER_ROLES.CLIENT_ADMIN, sessionId: 1 });
    const staffTok = signAccessToken({ sub: 12, actorType: ACTOR_TYPES.CLIENT_USER, clientId: 1, role: USER_ROLES.CLIENT_STAFF, sessionId: 1 });

    // 1. Duplicate across workspaces (and deactivated user) + case-insensitive -> 409 USERNAME_TAKEN
    const dupRes = await fetch(`${baseUrl}/users`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'New Staff',
        email: 'new@c1.com',
        username: 'TAKEN.INACTIVE',
        mobile: '919876543299',
        password: 'Password123!',
      }),
    });
    assert.equal(dupRes.status, 409);
    const dupJson = await dupRes.json();
    assert.equal(dupJson.error.code, 'USERNAME_TAKEN');
    assert.equal(dupJson.error.field, 'username');

    // 2. Reserved & invalid usernames -> 400
    const resReserved = await fetch(`${baseUrl}/users`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'New Staff',
        email: 'new@c1.com',
        username: 'Admin',
        mobile: '919876543299',
        password: 'Password123!',
      }),
    });
    assert.equal(resReserved.status, 400);

    // 3. GET /users/check-username returns only { available } and does not leak user info
    const chkTaken = await fetch(`${baseUrl}/users/check-username?username=TAKEN.INACTIVE`, {
      headers: { Authorization: `Bearer ${adminTok}` },
    });
    assert.equal(chkTaken.status, 200);
    const chkBody = await chkTaken.json();
    assert.deepEqual(chkBody.data, { available: false });

    // 4. Staff cannot edit their own username -> 403
    const staffEditRes = await fetch(`${baseUrl}/users/12`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${staffTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'staff.renamed' }),
    });
    assert.equal(staffEditRes.status, 403);

    // 5. Admin edits staff username -> audited with oldUsername and newUsername
    const adminEditRes = await fetch(`${baseUrl}/users/12`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'staff.renamed' }),
    });
    assert.equal(adminEditRes.status, 200);
    const auditEntry = auditLogs.find((a) => a.action === 'USER_UPDATED');
    assert.ok(auditEntry);
    const meta = JSON.parse(auditEntry.metadata);
    assert.equal(meta.oldUsername, 'staff.one');
    assert.equal(meta.newUsername, 'staff.renamed');
  } finally {
    pool.query = origQuery;
    pool.connect = origConnect;
    await new Promise((resolve) => server.close(resolve));
  }
});
