import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ACTOR_TYPES, DEFAULT_SIDEBAR_LABELS, resolveSidebarConfig, resolveSidebarLabels, SIDEBAR_KEYS, USER_ROLES } from '@social-hub/shared';
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { signAccessToken } from '../src/utils/jwt.js';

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

test('resolveSidebarConfig enforces orgOverride -> globalConfig -> true precedence', () => {
  const defaults = resolveSidebarConfig({}, {});
  for (const key of SIDEBAR_KEYS) {
    assert.equal(defaults[key], true);
  }

  const withGlobal = resolveSidebarConfig({ reports: false, campaigns: false }, {});
  assert.equal(withGlobal.reports, false);
  assert.equal(withGlobal.campaigns, false);
  assert.equal(withGlobal.dashboard, true);

  const withOrgOverride = resolveSidebarConfig(
    { reports: false, campaigns: false, whatsapp: true },
    { reports: true, whatsapp: false }
  );
  assert.equal(withOrgOverride.reports, true);
  assert.equal(withOrgOverride.whatsapp, false);
  assert.equal(withOrgOverride.campaigns, false);
  assert.equal(withOrgOverride.settings, true);

  const defaultLabels = resolveSidebarLabels({}, {});
  assert.equal(defaultLabels.contacts, DEFAULT_SIDEBAR_LABELS.contacts);

  const customLabels = resolveSidebarLabels(
    { labels: { contacts: 'Voters', reports: 'Analytics' } },
    { labels: { contacts: 'Members' } }
  );
  assert.equal(customLabels.contacts, 'Members');
  assert.equal(customLabels.reports, 'Analytics');
  assert.equal(customLabels.dashboard, DEFAULT_SIDEBAR_LABELS.dashboard);
});

test('sidebar-settings endpoints enforce super_admin, support global + org overrides + reset, and propagate to /auth/me', async () => {
  const origQuery = pool.query.bind(pool);
  const origConnect = pool.connect.bind(pool);

  let globalSidebarConfig = {};
  const clientsDb = {
    10: { id: 10, name: 'Org Alpha', client_code: 'alpha', sidebar_config: {} },
    20: { id: 20, name: 'Org Beta', client_code: 'beta', sidebar_config: {} },
  };
  const auditLogs = [];

  const handleSql = async (sql, params = []) => {
    const q = String(sql);

    if (q.includes('FROM user_devices')) {
      return { rowCount: 1, rows: [{ id: 1, is_active: true, revoked_at: null, replaced_by_newer: false }] };
    }
    if (q.includes('FROM system_admins WHERE id = $1')) {
      return {
        rowCount: 1,
        rows: [{ id: 1, full_name: 'Super Admin', email: 'admin@test.com', is_active: true }],
      };
    }
    if (q.includes('FROM client_users u')) {
      const uid = Number(params[0]);
      const cid = uid === 102 ? 20 : 10;
      const role = uid === 101 ? USER_ROLES.CLIENT_STAFF : USER_ROLES.CLIENT_ADMIN;
      return {
        rowCount: 1,
        rows: [
          {
            id: uid,
            client_id: cid,
            full_name: 'Test User',
            email: 'user@test.com',
            user_type: role,
            is_active: true,
            deleted_at: null,
            client_code: clientsDb[cid].client_code,
            client_name: clientsDb[cid].name,
            client_status: 'active',
            client_is_active: true,
            client_deleted_at: null,
          },
        ],
      };
    }
    if (q.includes('FROM client_modules')) {
      return { rowCount: 1, rows: [{ module_key: 'contacts' }, { module_key: 'reports' }] };
    }
    if (q.includes('FROM user_permission_overrides') || q.includes('FROM role_permissions')) {
      return { rowCount: 0, rows: [] };
    }
    if (q.includes('FROM client_limits')) {
      return { rowCount: 0, rows: [] };
    }
    if (q.includes('CREATE TABLE IF NOT EXISTS') || q.includes('ALTER TABLE')) {
      return { rowCount: 0, rows: [] };
    }
    if (q.includes('FROM platform_sidebar_settings')) {
      return { rowCount: 1, rows: [{ sidebar_config: { ...globalSidebarConfig } }] };
    }
    if (q.includes('INSERT INTO platform_sidebar_settings')) {
      if (q.includes('DO NOTHING')) {
        return { rowCount: 0, rows: [] };
      }
      if (q.includes("sidebar_config = '{}'::jsonb")) {
        globalSidebarConfig = {};
      } else {
        globalSidebarConfig = JSON.parse(params[0]);
      }
      return { rowCount: 1, rows: [] };
    }
    if (q.includes("UPDATE clients SET sidebar_config = '{}'::jsonb WHERE deleted_at IS NULL")) {
      for (const c of Object.values(clientsDb)) c.sidebar_config = {};
      return { rowCount: 2, rows: [] };
    }
    if (q.includes('SELECT id, name, client_code, sidebar_config') && q.includes('FROM clients')) {
      const c = clientsDb[Number(params[0])];
      return c ? { rowCount: 1, rows: [{ ...c }] } : { rowCount: 0, rows: [] };
    }
    if (q.includes('SELECT sidebar_config FROM clients WHERE id = $1')) {
      const c = clientsDb[Number(params[0])];
      return c ? { rowCount: 1, rows: [{ sidebar_config: { ...c.sidebar_config } }] } : { rowCount: 0, rows: [] };
    }
    if (q.includes('UPDATE clients SET sidebar_config = $1::jsonb')) {
      const cid = Number(params[1]);
      if (clientsDb[cid]) clientsDb[cid].sidebar_config = JSON.parse(params[0]);
      return { rowCount: 1, rows: [] };
    }
    if (q.includes("UPDATE clients SET sidebar_config = '{}'::jsonb, updated_at = NOW() WHERE id = $1")) {
      const cid = Number(params[0]);
      if (clientsDb[cid]) clientsDb[cid].sidebar_config = {};
      return { rowCount: 1, rows: [] };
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
    const superToken = signAccessToken({
      sub: 1,
      actorType: ACTOR_TYPES.SUPER_ADMIN,
      role: USER_ROLES.SUPER_ADMIN,
      sessionId: 1,
    });
    const orgAAdminToken = signAccessToken({
      sub: 100,
      actorType: ACTOR_TYPES.CLIENT_USER,
      clientId: 10,
      role: USER_ROLES.CLIENT_ADMIN,
      sessionId: 1,
    });
    const orgAStaffToken = signAccessToken({
      sub: 101,
      actorType: ACTOR_TYPES.CLIENT_USER,
      clientId: 10,
      role: USER_ROLES.CLIENT_STAFF,
      sessionId: 1,
    });
    const orgBAdminToken = signAccessToken({
      sub: 102,
      actorType: ACTOR_TYPES.CLIENT_USER,
      clientId: 20,
      role: USER_ROLES.CLIENT_ADMIN,
      sessionId: 1,
    });

    // 1. Client admin & staff cannot access admin sidebar-settings
    const forbiddenRes = await fetch(`${baseUrl}/api/v1/admin/sidebar-settings`, {
      headers: { Authorization: `Bearer ${orgAAdminToken}` },
    });
    assert.equal(forbiddenRes.status, 403);

    // 2. Super admin updates Global Default (hide reports, rename contacts -> Voters)
    const putGlobalRes = await fetch(`${baseUrl}/api/v1/admin/sidebar-settings`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: null,
        sidebarConfig: { reports: false },
        sidebarLabels: { contacts: 'Voters' },
      }),
    });
    assert.equal(putGlobalRes.status, 200);
    const putGlobalBody = await putGlobalRes.json();
    assert.equal(putGlobalBody.data.scope, 'global');
    assert.equal(putGlobalBody.data.effectiveConfig.reports, false);
    assert.equal(putGlobalBody.data.effectiveLabels.contacts, 'Voters');

    // Both Org A (admin & staff) and Org B inherit global reports: false and label "Voters" via /auth/me
    for (const tok of [orgAAdminToken, orgAStaffToken, orgBAdminToken]) {
      const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
        headers: { Authorization: `Bearer ${tok}` },
      });
      assert.equal(meRes.status, 200);
      assert.equal(meRes.headers.get('cache-control'), 'no-store');
      const meBody = await meRes.json();
      assert.equal(meBody.data.user.sidebarConfig.reports, false);
      assert.equal(meBody.data.user.sidebarConfig.contacts, true);
      assert.equal(meBody.data.user.sidebarLabels.contacts, 'Voters');
    }

    // 3. Super admin overrides Org A only (reports: true, contacts: false, rename contacts -> Citizens)
    const putOrgARes = await fetch(`${baseUrl}/api/v1/admin/sidebar-settings`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: 10,
        sidebarConfig: { reports: true, contacts: false },
        sidebarLabels: { contacts: 'Citizens' },
      }),
    });
    assert.equal(putOrgARes.status, 200);

    const meOrgA = await (
      await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Authorization: `Bearer ${orgAStaffToken}` } })
    ).json();
    assert.equal(meOrgA.data.user.sidebarConfig.reports, true);
    assert.equal(meOrgA.data.user.sidebarConfig.contacts, false);
    assert.equal(meOrgA.data.user.sidebarLabels.contacts, 'Citizens');

    // Org B remains on Global Default
    const meOrgB = await (
      await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Authorization: `Bearer ${orgBAdminToken}` } })
    ).json();
    assert.equal(meOrgB.data.user.sidebarConfig.reports, false);
    assert.equal(meOrgB.data.user.sidebarConfig.contacts, true);
    assert.equal(meOrgB.data.user.sidebarLabels.contacts, 'Voters');

    // 4. Reset Org A to Global Default
    const resetOrgARes = await fetch(`${baseUrl}/api/v1/admin/sidebar-settings/reset`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: 10 }),
    });
    assert.equal(resetOrgARes.status, 200);
    const resetBody = await resetOrgARes.json();
    assert.deepEqual(resetBody.data.orgOverride, {});
    assert.equal(resetBody.data.effectiveConfig.reports, false);
    assert.equal(resetBody.data.effectiveConfig.contacts, true);
    assert.equal(resetBody.data.effectiveLabels.contacts, 'Voters');

    // 5. Invalid key rejected with 400
    const badKeyRes = await fetch(`${baseUrl}/api/v1/admin/sidebar-settings`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: null, sidebarConfig: { not_a_real_key: false } }),
    });
    assert.equal(badKeyRes.status, 400);

    assert.ok(auditLogs.some((l) => l.action === 'sidebar_settings_updated'));
  } finally {
    pool.query = origQuery;
    pool.connect = origConnect;
    await new Promise((resolve) => server.close(resolve));
  }
});
