import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import { ACTOR_TYPES, MODULE_KEYS } from '@social-hub/shared';
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { hashToken, signAccessToken, signRefreshToken } from '../src/utils/jwt.js';
import { parseDeviceNameFromUserAgent } from '../src/utils/userAgent.js';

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

test('parseDeviceNameFromUserAgent detects mobile OS before desktop OS', () => {
  const androidChrome =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  assert.equal(parseDeviceNameFromUserAgent(androidChrome), 'Chrome on Android');

  const androidSamsung =
    'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36';
  assert.equal(parseDeviceNameFromUserAgent(androidSamsung), 'Samsung Internet on Android');

  const iphoneSafari =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  assert.equal(parseDeviceNameFromUserAgent(iphoneSafari), 'Safari on iOS');

  const ipadChrome =
    'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1';
  assert.equal(parseDeviceNameFromUserAgent(ipadChrome), 'Chrome on iOS');

  const windowsEdge =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
  assert.equal(parseDeviceNameFromUserAgent(windowsEdge), 'Edge on Windows');

  const macSafari =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
  assert.equal(parseDeviceNameFromUserAgent(macSafari), 'Safari on macOS');

  const linuxFirefox =
    'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';
  assert.equal(parseDeviceNameFromUserAgent(linuxFirefox), 'Firefox on Linux');

  assert.equal(parseDeviceNameFromUserAgent('', 'Custom Fallback'), 'Custom Fallback');
});

test('POST /auth/login revokes prior active sessions for the same account across roles and stores Android UA', async (t) => {
  const passwordHash = await bcrypt.hash('Secret123!', 4);

  // Simulated user_devices table
  const sessions = [
    { id: 10, client_id: 1, actor_type: ACTOR_TYPES.CLIENT_USER, actor_id: 101, is_active: true, revoked_at: null, device_name: 'Edge on Windows' },
    { id: 11, client_id: 1, actor_type: ACTOR_TYPES.CLIENT_USER, actor_id: 102, is_active: true, revoked_at: null, device_name: 'Chrome on Android' },
    { id: 20, client_id: null, actor_type: ACTOR_TYPES.SUPER_ADMIN, actor_id: 1, is_active: true, revoked_at: null, device_name: 'Edge on Windows' },
  ];
  let nextSessionId = 100;

  const mockQuery = async (sql, params = []) => {
    if (sql.includes('FROM system_admins') && sql.includes('LOWER(email)')) {
      return {
        rows: [
          {
            id: 1,
            full_name: 'Super Admin',
            email: 'admin@example.com',
            password_hash: passwordHash,
            is_active: true,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM client_users u') && sql.includes('LOWER(u.email)')) {
      const email = params.length > 1 ? params[1] : params[0];
      const isStaff = email === 'staff@shoe.com';
      return {
        rows: [
          {
            id: isStaff ? 102 : 101,
            client_id: 1,
            full_name: isStaff ? 'Staff User' : 'Admin User',
            email,
            password_hash: passwordHash,
            user_type: isStaff ? 'client_staff' : 'client_admin',
            is_active: true,
            deleted_at: null,
            client_code: 'shoe',
            client_name: 'Shoe',
            client_status: 'active',
            client_is_active: true,
            client_deleted_at: null,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('UPDATE user_devices') && sql.includes('SET is_active = FALSE')) {
      const hasClientId = sql.includes('client_id = $1');
      const clientId = hasClientId ? params[0] : null;
      const actorType = hasClientId ? params[1] : params[0];
      const actorId = hasClientId ? params[2] : params[1];
      const revoked = [];
      for (const s of sessions) {
        if (
          s.actor_type === actorType &&
          s.actor_id === actorId &&
          (!hasClientId || s.client_id === clientId) &&
          s.is_active
        ) {
          s.is_active = false;
          s.revoked_at = new Date().toISOString();
          revoked.push({ id: s.id });
        }
      }
      return { rows: revoked, rowCount: revoked.length };
    }
    if (sql.includes('INSERT INTO user_devices')) {
      const id = nextSessionId++;
      const isSystemAdmin = sql.includes('VALUES (NULL,');
      const newRow = isSystemAdmin
        ? {
            id,
            client_id: null,
            actor_type: params[0],
            actor_id: params[1],
            device_name: params[3],
            is_active: true,
            revoked_at: null,
          }
        : {
            id,
            client_id: params[0],
            actor_type: params[1],
            actor_id: params[2],
            device_name: params[4],
            is_active: true,
            revoked_at: null,
          };
      sessions.push(newRow);
      return { rows: [{ id }], rowCount: 1 };
    }
    if (sql.includes('FROM client_modules')) {
      return {
        rows: Object.values(MODULE_KEYS).map((module_key) => ({ module_key })),
        rowCount: Object.values(MODULE_KEYS).length,
      };
    }
    return { rows: [], rowCount: 0 };
  };

  t.mock.method(pool, 'query', mockQuery);
  t.mock.method(pool, 'connect', async () => ({
    query: mockQuery,
    release: () => {},
  }));

  await withServer(async (baseUrl) => {
    // 1. client_admin logs in from Android Chrome -> revokes session 10, keeps staff session 11 active
    const res1 = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      },
      body: JSON.stringify({
        email: 'admin@shoe.com',
        password: 'Secret123!',
        clientCode: 'shoe',
        deviceName: 'Linux armv8l',
      }),
    });
    assert.equal(res1.status, 200);
    assert.equal(sessions.find((s) => s.id === 10).is_active, false);
    assert.equal(sessions.find((s) => s.id === 11).is_active, true);
    const adminNewSession = sessions.find((s) => s.actor_id === 101 && s.is_active);
    assert.equal(adminNewSession.device_name, 'Chrome on Android');

    // 2. super_admin logs in from Windows Edge -> revokes session 20
    const res2 = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      },
      body: JSON.stringify({
        email: 'admin@example.com',
        password: 'Secret123!',
        portal: 'admin',
      }),
    });
    assert.equal(res2.status, 200);
    assert.equal(sessions.find((s) => s.id === 20).is_active, false);
    const superAdminNewSession = sessions.find((s) => s.actor_type === ACTOR_TYPES.SUPER_ADMIN && s.is_active);
    assert.equal(superAdminNewSession.device_name, 'Edge on Windows');
  });
});

test('Revoked session replaced by newer login returns 401 SESSION_REPLACED on API and refresh', async (t) => {
  const accessToken = signAccessToken({
    sub: 101,
    actorType: 'client_user',
    role: 'client_admin',
    clientId: 1,
    sessionId: 10,
  });
  const refreshToken = signRefreshToken({
    sub: 101,
    actorType: 'client_user',
    clientId: 1,
    sessionId: 10,
  });

  t.mock.method(pool, 'query', async (sql) => {
    if (sql.includes('FROM user_devices d') && sql.includes('replaced_by_newer')) {
      return {
        rows: [
          {
            is_active: false,
            revoked_at: new Date().toISOString(),
            replaced_by_newer: true,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM user_devices') && sql.includes('replaced_by_newer')) {
      return {
        rows: [
          {
            id: 10,
            client_id: 1,
            actor_type: 'client_user',
            actor_id: 101,
            refresh_token_hash: hashToken(refreshToken),
            refresh_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
            is_active: false,
            revoked_at: new Date().toISOString(),
            replaced_by_newer: true,
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  });

  await withServer(async (baseUrl) => {
    const meRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    assert.equal(meRes.status, 401);
    const meJson = await meRes.json();
    assert.equal(meJson?.error?.code, 'SESSION_REPLACED');
    assert.match(meJson?.error?.message || '', /logged in on another device/i);

    const refRes = await fetch(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    assert.equal(refRes.status, 401);
    const refJson = await refRes.json();
    assert.equal(refJson?.error?.code, 'SESSION_REPLACED');
  });
});
