import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { ACTOR_TYPES, MODULE_KEYS, PERMISSIONS } from '@social-hub/shared';
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { invalidateAuthContext } from '../src/services/permissions.service.js';
import { safeExcelCell, buildExcelBuffer } from '../src/utils/tableExport.js';
import { maskPlaceholders, restoreAndCheckPlaceholders } from '../src/services/translation.service.js';
import { isTrustedCloudinaryUrl } from '../src/config/cloudinary.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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

function mockAuthQueries(sql, { role = 'client_admin', permissions = Object.values(PERMISSIONS) } = {}) {
  if (sql.includes('FROM user_devices')) {
    return { rows: [{ id: 1, is_active: true, revoked_at: null, replaced_by_newer: false }], rowCount: 1 };
  }
  if (sql.includes('FROM system_admins')) {
    return { rows: [{ id: 1, full_name: 'Super Admin', email: 'super@test.local', is_active: true }], rowCount: 1 };
  }
  if (sql.includes('FROM client_users u')) {
    return {
      rows: [
        {
          id: 10,
          client_id: 1,
          full_name: 'Client Admin',
          email: 'admin@test.local',
          user_type: role,
          is_active: true,
          deleted_at: null,
          client_code: 'demo',
          client_name: 'Demo',
          client_status: 'active',
          client_is_active: true,
          client_deleted_at: null,
        },
      ],
      rowCount: 1,
    };
  }
  if (sql.includes('FROM client_modules')) {
    return { rows: Object.values(MODULE_KEYS).map((module_key) => ({ module_key })), rowCount: 8 };
  }
  if (sql.includes('FROM user_roles ur') || sql.includes('FROM permissions p')) {
    return { rows: permissions.map((code) => ({ code })), rowCount: permissions.length };
  }
  if (sql.includes('FROM client_limits')) {
    return { rows: [{ max_allowed: 50, max_users: 50, max_whatsapp_accounts: 10 }], rowCount: 1 };
  }
  return null;
}

test('Batch 2: POST /client-errors redacts secrets and records error_logs', async (t) => {
  let capturedParams = null;
  t.mock.method(pool, 'query', async (sql, params) => {
    if (String(sql).includes('INSERT INTO error_logs')) {
      capturedParams = params;
      return { rows: [{ id: 1, error_id: params[0], created_at: new Date().toISOString() }], rowCount: 1 };
    }
    if (String(sql).includes('INSERT INTO client_error_logs')) {
      return { rows: [{ id: 1 }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const prevCloud = process.env.CLOUDINARY_CLOUD_NAME;
  process.env.CLOUDINARY_CLOUD_NAME = 'wqqq6cxn';
  try {
    assert.equal(isTrustedCloudinaryUrl('https://res.cloudinary.com/wqqq6cxn/image/upload/v1/social-hub/campaigns/test.jpg'), true);
    assert.equal(isTrustedCloudinaryUrl('https://res.cloudinary.com/othercloud/image/upload/v1/test.jpg'), false);
    assert.equal(isTrustedCloudinaryUrl('https://evil.example.com/payload.png'), false);
  } finally {
    if (prevCloud !== undefined) process.env.CLOUDINARY_CLOUD_NAME = prevCloud;
    else delete process.env.CLOUDINARY_CLOUD_NAME;
  }

  await withServer(async (baseUrl) => {
    const res = await fetch(`${baseUrl}/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        errorName: 'RuntimeError',
        message: 'Failed with Bearer secret-jwt-token-123 and password=mysecret',
        pagePath: '/campaigns',
        source: 'frontend',
      }),
    });
    const body = await res.json();
    assert.equal(res.status, 201);
    assert.equal(body.success, true);
    assert.ok(body.data.errorId);
    const joined = JSON.stringify(capturedParams);
    assert.ok(!joined.includes('secret-jwt-token-123'), 'Bearer token must be redacted');
    assert.ok(!joined.includes('mysecret'), 'Password must be redacted');
  });
});

test('Batch 2: GET /admin/error-logs enforces super_admin only', async (t) => {
  invalidateAuthContext();
  t.mock.method(pool, 'query', async (sql) => {
    const s = String(sql);
    const auth = mockAuthQueries(s);
    if (auth) return auth;
    if (s.includes('FROM error_logs') && s.includes('COUNT(*)')) {
      return { rows: [{ total: 1 }], rowCount: 1 };
    }
    if (s.includes('FROM error_logs')) {
      return { rows: [{ error_id: 'ERR-1', error_name: 'TestError', message: 'boom', severity: 'error' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const superToken = signAccessToken({ sub: 1, actorType: ACTOR_TYPES.SUPER_ADMIN, role: 'super_admin', sessionId: 1 });
  const clientToken = signAccessToken({ sub: 10, actorType: ACTOR_TYPES.CLIENT_USER, clientId: 1, role: 'client_admin', sessionId: 1 });

  const prevCloud = process.env.CLOUDINARY_CLOUD_NAME;
  process.env.CLOUDINARY_CLOUD_NAME = 'wqqq6cxn';
  try {
    assert.equal(isTrustedCloudinaryUrl('https://res.cloudinary.com/wqqq6cxn/image/upload/v1/social-hub/campaigns/test.jpg'), true);
    assert.equal(isTrustedCloudinaryUrl('https://res.cloudinary.com/othercloud/image/upload/v1/test.jpg'), false);
    assert.equal(isTrustedCloudinaryUrl('https://evil.example.com/payload.png'), false);
  } finally {
    if (prevCloud !== undefined) process.env.CLOUDINARY_CLOUD_NAME = prevCloud;
    else delete process.env.CLOUDINARY_CLOUD_NAME;
  }

  await withServer(async (baseUrl) => {
    const forbidden = await fetch(`${baseUrl}/admin/error-logs`, {
      headers: { Authorization: `Bearer ${clientToken}` },
    });
    assert.equal(forbidden.status, 403);

    const allowed = await fetch(`${baseUrl}/admin/error-logs`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(allowed.status, 200);
    const body = await allowed.json();
    assert.equal(body.success, true);
  });
});

test('Batch 2: tableExport neutralizes formula injection (CWE-1236) and builds XLSX', async () => {
  assert.equal(safeExcelCell('=CMD()'), "'=CMD()");
  assert.equal(safeExcelCell('+1234'), "'+1234");
  assert.equal(safeExcelCell('-1234'), "'-1234");
  assert.equal(safeExcelCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(safeExcelCell('Normal text'), 'Normal text');

  const buffer = await buildExcelBuffer({
    title: 'Contacts Export',
    columns: [
      { key: 'name', header: 'Name' },
      { key: 'formula', header: 'Note' },
    ],
    rows: [{ name: 'Asha', formula: '=1+1' }],
  });
  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 100);
});

test('Batch 2: Smart Excel Contact Import classifies duplicates, invalid, and offline WhatsApp fallback', async (t) => {
  invalidateAuthContext();
  t.mock.method(pool, 'query', async (sql) => {
    const s = String(sql);
    const auth = mockAuthQueries(s);
    if (auth) return auth;
    if (s.includes('FROM custom_fields')) return { rows: [], rowCount: 0 };
    if (s.includes('FROM contacts WHERE client_id')) {
      return { rows: [{ id: 99, full_name: 'Already Exists', mobile_number: '+919876543210' }], rowCount: 1 };
    }
    if (s.includes('FROM whatsapp_accounts')) {
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  });

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRows([
    ['full_name', 'mobile_number'],
    ['Already Exists', '9876543210'],
    ['Fresh One', '9876500001'],
    ['Dup In File', '9876500001'],
    ['Bad Number', '123'],
  ]);
  const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

  const clientToken = signAccessToken({ sub: 10, actorType: ACTOR_TYPES.CLIENT_USER, clientId: 1, role: 'client_admin', sessionId: 1 });

  const prevCloud = process.env.CLOUDINARY_CLOUD_NAME;
  process.env.CLOUDINARY_CLOUD_NAME = 'wqqq6cxn';
  try {
    assert.equal(isTrustedCloudinaryUrl('https://res.cloudinary.com/wqqq6cxn/image/upload/v1/social-hub/campaigns/test.jpg'), true);
    assert.equal(isTrustedCloudinaryUrl('https://res.cloudinary.com/othercloud/image/upload/v1/test.jpg'), false);
    assert.equal(isTrustedCloudinaryUrl('https://evil.example.com/payload.png'), false);
  } finally {
    if (prevCloud !== undefined) process.env.CLOUDINARY_CLOUD_NAME = prevCloud;
    else delete process.env.CLOUDINARY_CLOUD_NAME;
  }

  await withServer(async (baseUrl) => {
    const fd = new FormData();
    fd.append('file', new Blob([xlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'contacts.xlsx');
    const res = await fetch(`${baseUrl}/contacts/import/validate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${clientToken}` },
      body: fd,
    });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.data.summary.alreadyAddedCount, 1);
    assert.equal(body.data.summary.duplicateInFileCount, 1);
    assert.equal(body.data.summary.invalidCount, 1);
    assert.equal(body.data.summary.newCount, 1);
    assert.equal(body.data.summary.whatsappCheckPerformed, false);
  });
});

test('Batch 3: Campaigns reject past scheduledAt, empty messageColumn cells, and untrusted mediaUrl', async (t) => {
  invalidateAuthContext();
  t.mock.method(pool, 'query', async (sql) => {
    const s = String(sql);
    const auth = mockAuthQueries(s);
    if (auth) return auth;
    if (s.includes('FROM whatsapp_accounts')) {
      return { rows: [{ id: 5, status: 'connected', client_id: 1, is_active: true }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRows([
    ['full_name', 'phone', 'custom_msg'],
    ['Asha', '9876500001', ''],
  ]);
  const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());
  const clientToken = signAccessToken({ sub: 10, actorType: ACTOR_TYPES.CLIENT_USER, clientId: 1, role: 'client_admin', sessionId: 1 });

  const prevCloud = process.env.CLOUDINARY_CLOUD_NAME;
  process.env.CLOUDINARY_CLOUD_NAME = 'wqqq6cxn';
  try {
    assert.equal(isTrustedCloudinaryUrl('https://res.cloudinary.com/wqqq6cxn/image/upload/v1/social-hub/campaigns/test.jpg'), true);
    assert.equal(isTrustedCloudinaryUrl('https://res.cloudinary.com/othercloud/image/upload/v1/test.jpg'), false);
    assert.equal(isTrustedCloudinaryUrl('https://evil.example.com/payload.png'), false);
  } finally {
    if (prevCloud !== undefined) process.env.CLOUDINARY_CLOUD_NAME = prevCloud;
    else delete process.env.CLOUDINARY_CLOUD_NAME;
  }

  await withServer(async (baseUrl) => {
    // 1. Past scheduledAt rejected
    const fdPast = new FormData();
    fdPast.append('file', new Blob([xlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'c.xlsx');
    fdPast.append('whatsappAccountId', '5');
    fdPast.append('messageTemplate', 'Hello {full_name}');
    fdPast.append('scheduledAt', new Date(Date.now() - 60_000).toISOString());
    const pastRes = await fetch(`${baseUrl}/campaigns/from-excel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${clientToken}` },
      body: fdPast,
    });
    assert.equal(pastRes.status, 400);

    // 2. Empty messageColumn cell rejected
    const fdEmptyMsg = new FormData();
    fdEmptyMsg.append('file', new Blob([xlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'c.xlsx');
    fdEmptyMsg.append('whatsappAccountId', '5');
    fdEmptyMsg.append('messageColumn', 'custom_msg');
    const emptyRes = await fetch(`${baseUrl}/campaigns/from-excel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${clientToken}` },
      body: fdEmptyMsg,
    });
    assert.equal(emptyRes.status, 400);

    // 3. Untrusted mediaUrl rejected
    const fdUntrusted = new FormData();
    fdUntrusted.append('file', new Blob([xlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'c.xlsx');
    fdUntrusted.append('whatsappAccountId', '5');
    fdUntrusted.append('messageTemplate', 'Hello {full_name}');
    fdUntrusted.append('mediaType', 'image');
    fdUntrusted.append('mediaUrl', 'https://evil.example.com/payload.png');
    const untrustedRes = await fetch(`${baseUrl}/campaigns/from-excel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${clientToken}` },
      body: fdUntrusted,
    });
    assert.equal(untrustedRes.status, 400);

    // 4. Invalid media MIME rejected on /campaigns/media
    const fdBadMime = new FormData();
    fdBadMime.append('file', new Blob([Buffer.from('hello')], { type: 'application/x-msdownload' }), 'bad.exe');
    const badMimeRes = await fetch(`${baseUrl}/campaigns/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${clientToken}` },
      body: fdBadMime,
    });
    assert.equal(badMimeRes.status, 400);
  });
});

test('Batch 4: Placeholder masking preserves tokens and /translate returns 503 when unconfigured', async (t) => {
  const { maskedText, tokens } = maskPlaceholders('Hello {full_name}, your ward is {ward_no}.');
  assert.equal(maskedText, 'Hello [[VAR_0]], your ward is [[VAR_1]].');
  assert.deepEqual(tokens, ['{full_name}', '{ward_no}']);

  const ok = restoreAndCheckPlaceholders('नमस्ते [[VAR_0]], आपका वार्ड [[VAR_1]] है।', tokens);
  assert.equal(ok.text, 'नमस्ते {full_name}, आपका वार्ड {ward_no} है।');
  assert.deepEqual(ok.missingPlaceholders, []);

  const missing = restoreAndCheckPlaceholders('नमस्ते [[VAR_0]]।', tokens);
  assert.deepEqual(missing.missingPlaceholders, ['{ward_no}']);

  invalidateAuthContext();
  t.mock.method(pool, 'query', async (sql) => mockAuthQueries(String(sql)) || { rows: [], rowCount: 0 });
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevGoogle = process.env.GOOGLE_TRANSLATE_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_TRANSLATE_API_KEY;

  const clientToken = signAccessToken({ sub: 10, actorType: ACTOR_TYPES.CLIENT_USER, clientId: 1, role: 'client_admin', sessionId: 1 });
  try {
    const prevCloud = process.env.CLOUDINARY_CLOUD_NAME;
  process.env.CLOUDINARY_CLOUD_NAME = 'wqqq6cxn';
  try {
    assert.equal(isTrustedCloudinaryUrl('https://res.cloudinary.com/wqqq6cxn/image/upload/v1/social-hub/campaigns/test.jpg'), true);
    assert.equal(isTrustedCloudinaryUrl('https://res.cloudinary.com/othercloud/image/upload/v1/test.jpg'), false);
    assert.equal(isTrustedCloudinaryUrl('https://evil.example.com/payload.png'), false);
  } finally {
    if (prevCloud !== undefined) process.env.CLOUDINARY_CLOUD_NAME = prevCloud;
    else delete process.env.CLOUDINARY_CLOUD_NAME;
  }

  await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/message-templates/translate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${clientToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: 'Hello {full_name}, welcome!',
          sourceLang: 'en',
          targetLang: 'hi',
        }),
      });
      const body = await res.json();
      assert.equal(res.status, 503);
      assert.equal(body.error.code, 'TRANSLATION_NOT_CONFIGURED');
    });
  } finally {
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    if (prevGoogle !== undefined) process.env.GOOGLE_TRANSLATE_API_KEY = prevGoogle;
  }

  const seedSql = await fs.readFile(path.join(__dirname, '../src/database/seeds/003_seed_premade_translations.sql'), 'utf8');
  for (const tplName of ['Birthday Greeting', 'Event / Outreach Notice', 'Wedding / Celebration Invitation', 'Document / Receipt Notice']) {
    assert.ok(seedSql.includes(tplName), `Missing seed translation for ${tplName}`);
  }
  assert.ok(seedSql.includes("'en'") && seedSql.includes("'hi'") && seedSql.includes("'gu'"));
  assert.ok(seedSql.includes('{full_name}'));
});
