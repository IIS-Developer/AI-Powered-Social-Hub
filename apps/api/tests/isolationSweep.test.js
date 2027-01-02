import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ACTOR_TYPES, USER_ROLES } from '@social-hub/shared';
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { collectApiCoverage } from '../../../scripts/validation-coverage-api.mjs';

function startServer() {
  const app = createApp();
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}/api/v1` });
    });
  });
}

test('Tenant isolation sweep: super_admin routes reject client tokens and tenant routes never leak cross-tenant data', async () => {
  const origQuery = pool.query.bind(pool);
  const origConnect = pool.connect.bind(pool);

  const tenantAUser = {
    id: 101,
    client_id: 1,
    full_name: 'Tenant A Admin',
    email: 'admin@tenant-a.local',
    username: 'tenant.a.admin',
    user_type: 'client_admin',
    is_active: true,
    deleted_at: null,
    client_code: 'tenant-a',
    client_name: 'Tenant A',
    client_status: 'active',
    client_is_active: true,
    client_deleted_at: null,
    client_sidebar_config: {},
  };

  const tenantBRecordIds = {
    contact: 2002,
    group: 2003,
    user: 2004,
    template: 2005,
    campaign: 2006,
    pdfTemplate: 2007,
    whatsappAccount: 2008,
  };

  const observedClientIdsInQueries = [];

  const handleSql = async (sql, params = []) => {
    const q = String(sql);
    if (q.includes('FROM user_devices')) {
      return { rowCount: 1, rows: [{ id: 1, is_active: true, revoked_at: null, replaced_by_newer: false }] };
    }
    if (q.includes('FROM client_users u') && q.includes('JOIN clients c')) {
      return { rowCount: 1, rows: [tenantAUser] };
    }
    if (q.includes('FROM client_modules')) {
      return {
        rowCount: 6,
        rows: [
          { module_key: 'contacts', is_enabled: true },
          { module_key: 'whatsapp', is_enabled: true },
          { module_key: 'campaigns', is_enabled: true },
          { module_key: 'template_studio', is_enabled: true },
          { module_key: 'reports', is_enabled: true },
          { module_key: 'dynamic_fields', is_enabled: true },
        ],
      };
    }
    if (q.includes('FROM permissions') || q.includes('role_permissions') || q.includes('user_permission_overrides')) {
      return { rowCount: 0, rows: [] };
    }
    if (q.includes('FROM platform_sidebar_settings')) {
      return { rowCount: 1, rows: [{ sidebar_config: {} }] };
    }
    if (q.includes('client_id = $1') && params.length > 0) {
      observedClientIdsInQueries.push(Number(params[0]));
    }
    // Never return Tenant B's records when queried with Tenant A's client_id
    return { rowCount: 0, rows: [] };
  };

  pool.query = handleSql;
  pool.connect = async () => ({ query: handleSql, release: () => {} });

  const { server, baseUrl } = await startServer();
  try {
    const clientToken = signAccessToken({
      sub: 101,
      actorType: ACTOR_TYPES.CLIENT_USER,
      role: USER_ROLES.CLIENT_ADMIN,
      clientId: 1,
      sessionId: 1,
    });

    // 1. Every /admin/* route enumerated from the Express router must reject client_admin with 403
    const coverage = await collectApiCoverage();
    const adminRoutes = coverage.routes.filter((r) => r.path.startsWith('/api/v1/admin/'));
    assert.ok(adminRoutes.length > 0, 'Expected admin routes to be enumerated');

    for (const route of adminRoutes) {
      const testPath = route.path
        .replace('/api/v1', '')
        .replace(/:[a-zA-Z0-9_]+/g, '1');
      const res = await fetch(`${baseUrl}${testPath}`, {
        method: route.method,
        headers: {
          Authorization: `Bearer ${clientToken}`,
          'Content-Type': 'application/json',
        },
        body: ['POST', 'PUT', 'PATCH'].includes(route.method) ? JSON.stringify({}) : undefined,
      });
      assert.ok(
        res.status === 403 || res.status === 400,
        `Admin route ${route.method} ${route.path} returned ${res.status} for client_admin`
      );
      assert.notEqual(res.status, 200, `Admin route ${route.method} ${route.path} allowed client_admin!`);
    }

    // 2. Spoofing x-client-id: 2 as client_admin must NEVER switch tenant or leak Tenant B data
    const crossTenantReads = [
      `/contacts/${tenantBRecordIds.contact}`,
      `/contact-groups/${tenantBRecordIds.group}`,
      `/users/${tenantBRecordIds.user}`,
      `/message-templates/${tenantBRecordIds.template}`,
      `/campaigns/${tenantBRecordIds.campaign}`,
      `/pdf/templates/${tenantBRecordIds.pdfTemplate}`,
      `/whatsapp/accounts/${tenantBRecordIds.whatsappAccount}/qr`,
    ];

    for (const p of crossTenantReads) {
      const res = await fetch(`${baseUrl}${p}`, {
        headers: {
          Authorization: `Bearer ${clientToken}`,
          'x-client-id': '2',
        },
      });
      assert.ok(
        [403, 404].includes(res.status),
        `Cross-tenant read ${p} with spoofed x-client-id returned ${res.status}`
      );
    }

    // Verify all tenant-scoped queries used client_id = 1, never 2
    assert.ok(
      observedClientIdsInQueries.every((id) => id === 1),
      `Expected all tenant queries to use client_id=1, saw: ${JSON.stringify(observedClientIdsInQueries)}`
    );
  } finally {
    pool.query = origQuery;
    pool.connect = origConnect;
    await new Promise((resolve) => server.close(resolve));
  }
});
