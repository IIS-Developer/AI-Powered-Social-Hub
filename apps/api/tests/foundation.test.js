import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import {
  FIELD_TYPES,
  MESSAGE_STATUSES,
  PDF_MAPPING_SOURCE_MODES,
  PERMISSIONS,
  USER_ROLES,
  loginSchema,
} from '@social-hub/shared';
import { pool } from '../src/config/db.js';
import { AppError } from '../src/utils/appError.js';
import { hashToken, signAccessToken, verifyAccessToken } from '../src/utils/jwt.js';
import { hashPassword, verifyPassword } from '../src/utils/password.js';
import { errorHandler } from '../src/middlewares/error.middleware.js';
import { requireTenant } from '../src/middlewares/tenant.middleware.js';
import { requireModule, requirePermission, requireRole } from '../src/middlewares/permission.middleware.js';
import { renderPersonalizedPdf, resolveFieldText } from '../src/modules/pdf-generation/pdfRenderer.service.js';
import { normalizeWhatsappDigits } from '../src/modules/whatsapp/whatsappProvider.adapter.js';
import { createApp } from '../src/app.js';

test('Shared constants include required roles, permissions, field types, and statuses', () => {
  assert.equal(USER_ROLES.SUPER_ADMIN, 'super_admin');
  assert.equal(USER_ROLES.CLIENT_ADMIN, 'client_admin');
  assert.equal(USER_ROLES.CLIENT_STAFF, 'client_staff');
  assert.ok(FIELD_TYPES.some((f) => f.key === 'text' && f.mvp));
  assert.equal(PDF_MAPPING_SOURCE_MODES.MANUAL_ENTRY, 'manual_entry');
  assert.equal(MESSAGE_STATUSES.DELIVERED, 'delivered');
  assert.equal(PERMISSIONS.PDF_TEMPLATES_EDIT, 'pdf_templates:edit');
});

test('Login validation schema rejects invalid email and short password', () => {
  const invalid = loginSchema.safeParse({ email: 'not-an-email', password: '123' });
  assert.equal(invalid.success, false);

  const valid = loginSchema.safeParse({
    email: 'admin@election-demo.local',
    password: 'Client@12345',
    clientCode: 'election-demo',
    portal: 'admin',
  });
  assert.equal(valid.success, true);

  const badCode = loginSchema.safeParse({
    email: 'admin@election-demo.local',
    password: 'Client@12345',
    clientCode: 'bad code!',
  });
  assert.equal(badCode.success, false);
});

test('Password hashing and JWT signing/verification round-trip cleanly', async () => {
  const hash = await hashPassword('Client@12345');
  assert.equal(await verifyPassword('Client@12345', hash), true);
  assert.equal(await verifyPassword('WrongPass', hash), false);

  const token = signAccessToken({ sub: 10, actorType: 'client_user', clientId: 1, role: 'client_admin', sessionId: 5 });
  const decoded = verifyAccessToken(token);
  assert.equal(decoded.sub, 10);
  assert.equal(decoded.clientId, 1);
  assert.notEqual(hashToken(token), token);
});

test('Tenant isolation ignores forged client headers/body for client users and requires client selection for Super Admin', async () => {
  let errCaptured = null;
  await requireTenant({ auth: { role: USER_ROLES.SUPER_ADMIN, clientId: null }, headers: {}, query: {}, body: {} }, {}, (err) => {
    errCaptured = err;
  });
  assert.ok(errCaptured instanceof AppError);
  assert.equal(errCaptured.statusCode, 400);
  assert.equal(errCaptured.code, 'CLIENT_SELECTION_REQUIRED');

  const req = {
    auth: { role: USER_ROLES.CLIENT_ADMIN, clientId: 2 },
    headers: { 'x-client-id': '1' },
    query: { clientId: '1' },
    body: { client_id: 999 },
  };
  let nextErr = null;
  await requireTenant(req, {}, (err) => {
    nextErr = err || null;
  });
  assert.equal(nextErr, null);
  assert.equal(req.tenantId, 2);
});

test('Super Admin has all powers across role/module/permission checks while staff remain restricted', async () => {
  let saErr = null;
  await requirePermission(PERMISSIONS.PDF_TEMPLATES_EDIT)(
    { auth: { role: USER_ROLES.SUPER_ADMIN, actorType: 'super_admin', userId: 1, permissions: ['*'] } },
    {},
    (err) => {
      saErr = err || null;
    }
  );
  assert.equal(saErr, null);

  let roleErr = null;
  await requireRole(USER_ROLES.SUPER_ADMIN)(
    { auth: { role: USER_ROLES.CLIENT_STAFF, actorType: 'client_user', clientId: 1, userId: 2 }, originalUrl: '/api/v1/admin/clients', method: 'GET', get: () => null },
    {},
    (err) => {
      roleErr = err;
    }
  );
  assert.ok(roleErr instanceof AppError);
  assert.equal(roleErr.statusCode, 403);

  let permErr = null;
  await requirePermission(PERMISSIONS.CONTACTS_IMPORT)(
    { auth: { role: USER_ROLES.CLIENT_STAFF, actorType: 'client_user', clientId: 1, userId: 2, permissions: ['contacts:view'] }, originalUrl: '/api/v1/contacts/import', method: 'POST', get: () => null },
    {},
    (err) => {
      permErr = err;
    }
  );
  assert.ok(permErr instanceof AppError);
  assert.equal(permErr.code, 'FORBIDDEN_PERMISSION');

  let modErr = null;
  await requireModule('pdf_templates')(
    { auth: { role: USER_ROLES.CLIENT_ADMIN, actorType: 'client_user', clientId: 1, userId: 1, enabledModules: ['dashboard'] }, originalUrl: '/api/v1/pdf/templates', get: () => null },
    {},
    (err) => {
      modErr = err;
    }
  );
  assert.ok(modErr instanceof AppError);
  assert.equal(modErr.code, 'MODULE_DISABLED');
});

test('Excel row and manual placement rendering preserves all PDF pages and resolves mapped columns', async () => {
  const srcDoc = await PDFDocument.create();
  srcDoc.addPage([595, 842]);
  srcDoc.addPage([595, 842]);
  const templateBytes = Buffer.from(await srcDoc.save());

  const mappings = [
    {
      id: 1,
      field_key: 'guest_name',
      display_label: 'Guest Name',
      source_mode: 'dynamic_field',
      page_number: 2,
      x_ratio: 0.15,
      y_ratio: 0.3,
      width_ratio: 0.7,
      height_ratio: 0.1,
      font_size: 16,
      font_color: '#111827',
      alignment: 'center',
    },
    {
      id: 2,
      field_key: 'host_note',
      display_label: 'Host Note',
      source_mode: 'manual_entry',
      default_manual_value: 'VIP Entry',
      page_number: 1,
      x_ratio: 0.2,
      y_ratio: 0.5,
      width_ratio: 0.5,
      height_ratio: 0.08,
      font_size: 14,
      font_color: '#7B68EE',
      alignment: 'left',
    },
  ];

  assert.equal(
    resolveFieldText(mappings[0], { 'Guest Name': 'Rajesh Patel' }, { guest_name: 'Guest Name' }),
    'Rajesh Patel'
  );
  assert.equal(resolveFieldText(mappings[1], { 'Guest Name': 'Rajesh Patel' }, {}), 'VIP Entry');

  const { pdfBytes, renderedValues } = await renderPersonalizedPdf({
    templateBytes,
    mappings,
    rowData: { 'Guest Name': 'Rajesh Patel' },
    columnMapping: { guest_name: 'Guest Name' },
  });

  assert.equal(renderedValues.guest_name, 'Rajesh Patel');
  assert.equal(renderedValues.host_note, 'VIP Entry');
  const outDoc = await PDFDocument.load(pdfBytes);
  assert.equal(outDoc.getPageCount(), 2);
});

test('Indic text PDF rendering handles fallback gracefully without ReferenceError', async () => {
  const srcDoc = await PDFDocument.create();
  srcDoc.addPage([595, 842]);
  const templateBytes = Buffer.from(await srcDoc.save());

  const { pdfBytes, renderedValues } = await renderPersonalizedPdf({
    templateBytes,
    mappings: [
      {
        id: 1,
        field_key: 'guest_name',
        display_label: 'Guest Name',
        source_mode: 'dynamic_field',
        page_number: 1,
        x_ratio: 0.15,
        y_ratio: 0.3,
        width_ratio: 0.7,
        height_ratio: 0.1,
        font_size: 16,
        font_color: '#111827',
        alignment: 'center',
      },
    ],
    rowData: { guest_name: 'શ્રી રાજેશ પટેલ' },
  });

  assert.equal(renderedValues.guest_name, 'શ્રી રાજેશ પટેલ');
  const outDoc = await PDFDocument.load(pdfBytes);
  assert.equal(outDoc.getPageCount(), 1);
});

test('Error handler masks raw PostgreSQL errors and formats validation errors safely', () => {
  function mockRes() {
    const out = { statusCode: 200, body: null };
    return {
      status(code) {
        out.statusCode = code;
        return this;
      },
      json(payload) {
        out.body = payload;
        return out;
      },
      out,
    };
  }

  const dupRes = mockRes();
  errorHandler({ code: '23505', detail: 'Key (client_id, mobile_number)=(1, 9876543210) already exists.' }, {}, dupRes, () => {});
  assert.equal(dupRes.out.statusCode, 409);
  assert.equal(dupRes.out.body.error.code, 'DUPLICATE_RECORD');
  assert.equal(dupRes.out.body.error.message.includes('client_id'), false);

  const dbDownRes = mockRes();
  errorHandler({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 127.0.0.1:5432' }, {}, dbDownRes, () => {});
  assert.equal(dbDownRes.out.statusCode, 503);
  assert.equal(dbDownRes.out.body.error.code, 'DATABASE_UNAVAILABLE');
});

test('Express app mounts /api/v1/health, /api/v1/foundation/blueprint, /api-docs.json and protects /api/v1/auth/me', async () => {
  const app = createApp();
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    const healthRes = await fetch(`${base}/api/v1/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.success, true);

    const bpRes = await fetch(`${base}/api/v1/foundation/blueprint`);
    assert.equal(bpRes.status, 200);
    const bpJson = await bpRes.json();
    assert.equal(bpJson.success, true);
    assert.equal(bpJson.data.schemaAreas.length, 8);
    assert.ok(bpJson.data.totalTables >= 38);

    const swaggerRes = await fetch(`${base}/api-docs.json`);
    assert.equal(swaggerRes.status, 200);
    const swaggerJson = await swaggerRes.json();
    assert.equal(swaggerJson.openapi, '3.0.3');
    assert.ok(swaggerJson.paths['/auth/login']);

    const meRes = await fetch(`${base}/api/v1/auth/me`);
    assert.equal(meRes.status, 401);
    const meJson = await meRes.json();
    assert.equal(meJson.success, false);
    assert.equal(meJson.error.code, 'UNAUTHORIZED');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('normalizeWhatsappDigits avoids double country codes and respects explicit formats', () => {
  const prevDefault = process.env.DEFAULT_WHATSAPP_COUNTRY_CODE;
  delete process.env.DEFAULT_WHATSAPP_COUNTRY_CODE;
  try {
    assert.equal(normalizeWhatsappDigits('9106078839'), '9106078839');
    assert.equal(normalizeWhatsappDigits('9106078839', '91'), '919106078839');
    assert.equal(normalizeWhatsappDigits('+91 91060 78839', '91'), '919106078839');
    assert.equal(normalizeWhatsappDigits('919106078839', '91'), '919106078839');
    assert.equal(normalizeWhatsappDigits('+1 (415) 555-1234', '91'), '14155551234');
  } finally {
    if (prevDefault !== undefined) process.env.DEFAULT_WHATSAPP_COUNTRY_CODE = prevDefault;
  }
});

test('Protected campaign, PDF delivery, and reports delivery-log endpoints reject unauthenticated requests', async () => {
  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const [logsRes, campExcelRes, pdfSendRes] = await Promise.all([
      fetch(`http://127.0.0.1:${port}/api/v1/reports/delivery-logs`),
      fetch(`http://127.0.0.1:${port}/api/v1/campaigns/from-excel`, { method: 'POST' }),
      fetch(`http://127.0.0.1:${port}/api/v1/pdf/delivery/send`, { method: 'POST' }),
    ]);
    assert.equal(logsRes.status, 401);
    assert.equal(campExcelRes.status, 401);
    assert.equal(pdfSendRes.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Rate limiter middleware enforces max requests outside test mode and sets headers', async () => {
  const { createRateLimiter } = await import('../src/middlewares/rateLimit.middleware.js');
  const { env } = await import('../src/config/env.js');
  const prevEnv = env.nodeEnv;
  env.nodeEnv = 'development';
  try {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 2, message: 'Slow down' });
    const makeRes = () => {
      const headers = {};
      return {
        statusCode: 200,
        body: null,
        setHeader(k, v) { headers[k] = v; },
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
        headers,
      };
    };
    let nextCalls = 0;
    const req = { ip: '10.0.0.1', baseUrl: '/api/v1', path: '/auth/login' };
    limiter(req, makeRes(), () => { nextCalls += 1; });
    limiter(req, makeRes(), () => { nextCalls += 1; });
    const blockedRes = makeRes();
    limiter(req, blockedRes, () => { nextCalls += 1; });
    assert.equal(nextCalls, 2);
    assert.equal(blockedRes.statusCode, 429);
    assert.equal(blockedRes.body?.error?.code, 'RATE_LIMIT_EXCEEDED');
  } finally {
    env.nodeEnv = prevEnv;
  }
});

after(async () => {
  await pool.end();
});
