import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { MODULE_KEYS } from '@social-hub/shared';
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { hashToken, signRefreshToken } from '../src/utils/jwt.js';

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

test('Concurrent POST /auth/refresh with same sh_client_refresh_token keeps session alive (both 200)', async (t) => {
  const rawRefresh = signRefreshToken({
    sub: 101,
    actorType: 'client_user',
    clientId: 10,
    sessionId: 701,
  });
  let currentHash = hashToken(rawRefresh);
  let updateCount = 0;

  t.mock.method(pool, 'query', async (sql, params = []) => {
    if (sql.includes('FROM user_devices') && sql.includes('WHERE id = $1')) {
      return {
        rows: [
          {
            id: 701,
            client_id: 10,
            actor_type: 'client_user',
            actor_id: 101,
            refresh_token_hash: currentHash,
            refresh_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
            is_active: true,
            revoked_at: null,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('SELECT client_code FROM clients')) {
      return { rows: [{ client_code: 'shoe' }], rowCount: 1 };
    }
    if (sql.includes('FROM client_users u')) {
      return {
        rows: [
          {
            user_type: 'client_admin',
            is_active: true,
            deleted_at: null,
            client_status: 'active',
            client_is_active: true,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('UPDATE user_devices') && sql.includes('SET refresh_token_hash')) {
      updateCount += 1;
      currentHash = params[0];
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM client_modules')) {
      return {
        rows: Object.values(MODULE_KEYS).map((module_key) => ({ module_key })),
        rowCount: Object.values(MODULE_KEYS).length,
      };
    }
    return { rows: [], rowCount: 0 };
  });

  await withServer(async (baseUrl) => {
    const reqInit = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://shoe.localhost:3000',
        Cookie: `sh_client_refresh_token=${rawRefresh}`,
        'x-auth-portal': 'client',
      },
      body: JSON.stringify({ portal: 'client' }),
    };

    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/auth/refresh`, reqInit),
      fetch(`${baseUrl}/auth/refresh`, reqInit),
    ]);

    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(updateCount, 1, 'Concurrent refreshes should share a single DB rotation');
    const j1 = await r1.json();
    const j2 = await r2.json();
    assert.ok(j1.data?.accessToken);
    assert.equal(j1.data?.accessToken, j2.data?.accessToken);
  });
});
