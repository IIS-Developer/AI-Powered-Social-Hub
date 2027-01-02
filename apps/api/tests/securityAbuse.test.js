import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { signAccessToken, signRefreshToken, verifyAccessToken } from '../src/utils/jwt.js';
import { hashPassword, needsPasswordRehash, verifyDummyPassword } from '../src/utils/password.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function startServer() {
  const app = createApp();
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

test('Security abuse suite: CORS, headers, dev-route prod lock, JWT attacks, password cost, and no dangerouslySetInnerHTML', async () => {
  const { server, baseUrl } = await startServer();
  const prevNodeEnv = process.env.NODE_ENV;
  try {
    // 1. Hostile CORS origin rejected with 403
    const corsRes = await fetch(`${baseUrl}/api/v1/health`, {
      headers: { Origin: 'https://evil-attacker.example.com' },
    });
    assert.equal(corsRes.status, 403);
    assert.equal(corsRes.headers.get('access-control-allow-origin'), null);

    // 2. Security headers present and X-Powered-By stripped
    const healthRes = await fetch(`${baseUrl}/api/v1/health`);
    assert.equal(healthRes.headers.get('x-powered-by'), null);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');

    // 3. Dev simulate route returns 404 when NODE_ENV=production
    process.env.NODE_ENV = 'production';
    const devRes = await fetch(`${baseUrl}/api/v1/dev/simulate/500`);
    assert.equal(devRes.status, 404);

    // 3b. Swagger gate respects SWAGGER_ACCESS=protected and SWAGGER_ACCESS=off
    process.env.SWAGGER_ACCESS = 'protected';
    const swaggerProtected = await fetch(`${baseUrl}/api-docs.json`);
    assert.equal(swaggerProtected.status, 401);
    process.env.SWAGGER_ACCESS = 'off';
    const swaggerOff = await fetch(`${baseUrl}/api-docs.json`);
    assert.equal(swaggerOff.status, 404);
    delete process.env.SWAGGER_ACCESS;

    process.env.NODE_ENV = prevNodeEnv;

    // 4. Prototype pollution & malformed JSON do not crash or pollute Object.prototype
    const protoRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"email":"a@b.com","password":"Password1","__proto__":{"polluted":true}}',
    });
    assert.ok([400, 401, 429].includes(protoRes.status));
    assert.equal(({}).polluted, undefined);

    // 5. JWT alg=none & token confusion checks
    const fakeNoneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const fakePayload = Buffer.from(JSON.stringify({ sub: 1, role: 'super_admin' })).toString('base64url');
    const algNoneToken = `${fakeNoneHeader}.${fakePayload}.`;
    assert.throws(() => verifyAccessToken(algNoneToken));

    const refresh = signRefreshToken({ sub: 1, actorType: 'client_user', sessionId: 1 });
    assert.throws(() => verifyAccessToken(refresh), 'Refresh token must not verify as access token');

    const access = signAccessToken({ sub: 1, actorType: 'client_user', role: 'client_admin', clientId: 1, sessionId: 1 });
    const decoded = verifyAccessToken(access);
    assert.equal(decoded.sub, 1);

    // 6. Password hashing cost 12 & rehash detection
    const h12 = await hashPassword('TestPass123');
    assert.equal(needsPasswordRehash(h12), false);
    assert.equal(needsPasswordRehash('$2a$10$abcdefghijklmnopqrstuv123456789012345678901234567890'), true);
    const dummyOk = await verifyDummyPassword('any-password');
    assert.equal(dummyOk, false);

    // 7. No dangerouslySetInnerHTML anywhere in apps/web/src
    const webSrc = path.resolve(__dirname, '../../web/src');
    const scanDir = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) scanDir(full);
        else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) {
          const content = fs.readFileSync(full, 'utf8');
          assert.equal(content.includes('dangerouslySetInnerHTML'), false, `Found dangerouslySetInnerHTML in ${full}`);
        }
      }
    };
    scanDir(webSrc);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    await new Promise((resolve) => server.close(resolve));
  }
});
