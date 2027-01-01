import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectApiCoverage } from '../../../scripts/validation-coverage-api.mjs';
import { collectWebCoverage } from '../../../scripts/validation-coverage-web.mjs';
import {
  emailSchema,
  fieldKeySchema,
  loginSchema,
  mobileSchema,
  organizationNameSchema,
  personNameSchema,
  placeholderTextSchema,
  slugSchema,
  usernameSchema,
} from '@social-hub/shared';
import { validateJobPayload, validateUpload } from '../src/middlewares/validate.middleware.js';
import { z } from 'zod';
import { createApp } from '../src/app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test('API validation coverage gate: 100% of routes, sockets, jobs, env, and internal bridge', async () => {
  const report = await collectApiCoverage();
  const missing = report.routes.filter((r) => !r.covered).map((r) => `${r.method} ${r.path}`);
  assert.deepEqual(missing, [], `Routes missing validation: ${missing.join(', ')}`);
  assert.equal(report.routeCoveragePct, 100);
  assert.equal(
    report.nonHttp.socketEvents.every((s) => s.validated),
    true,
    'Every socket event must be validated'
  );
  assert.equal(
    report.nonHttp.processors.every((p) => p.validated),
    true,
    'Every BullMQ processor must validate job.data'
  );
  assert.equal(report.nonHttp.envValidated, true, 'Environment variables must be validated at boot');
  assert.equal(report.nonHttp.internalBridgeValidated, true, 'Internal bridge must validate params and body');

  const webReport = collectWebCoverage();
  assert.equal(webReport.handwrittenFormItems, 0, 'Zero handwritten Form.Item rules allowed');
  assert.equal(webReport.unvalidatedFormItems, 0, 'Zero unvalidated Form.Items allowed');
  assert.equal(webReport.coveragePct, 100, 'Web Form.Item coverage must be 100%');
});

test('Regression corpus: valid-payloads.json passes shared validators', () => {
  const corpus = JSON.parse(
    fs.readFileSync(path.join(__dirname, 'fixtures/valid-payloads.json'), 'utf8')
  );
  assert.equal(loginSchema.safeParse(corpus.auth.login).success, true);
  assert.equal(emailSchema.safeParse(corpus.auth.forgotPassword.email).success, true);
  assert.equal(usernameSchema.safeParse(corpus.auth.forgotPassword.username).success, true);
  assert.equal(personNameSchema.safeParse(corpus.users.create.fullName).success, true);
  assert.equal(emailSchema.safeParse(corpus.users.create.email).success, true);
  assert.equal(usernameSchema.safeParse(corpus.users.create.username).success, true);
  assert.equal(mobileSchema.safeParse(corpus.users.create.mobile).success, true);
  assert.equal(fieldKeySchema.safeParse(corpus.dynamicFields.create.fieldKey).success, true);
  assert.equal(placeholderTextSchema().safeParse(corpus.messageTemplates.create.body).success, true);
  assert.equal(slugSchema.safeParse(corpus.admin.createClient.clientCode).success, true);
  assert.equal(organizationNameSchema.safeParse(corpus.admin.createClient.name).success, true);
});

test('Malformed params, invalid uploads, and invalid job payloads fail with 400/Error cleanly', async () => {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    const resp = await fetch(`http://127.0.0.1:${port}/api/v1/public/workspace/bad$$slug`);
    const body = await resp.json();
    assert.equal(resp.status, 400);
    assert.equal(body.error.code, 'VALIDATION_ERROR');
  } finally {
    server.close();
  }

  assert.throws(
    () => validateJobPayload(z.object({ campId: z.number().int().positive() }), { campId: -1 }, 'campaignSend'),
    /Invalid job payload/
  );

  const mw = validateUpload({ kind: 'pdf', required: true });
  let capturedErr = null;
  mw(
    { file: { originalname: 'fake.pdf', size: 10, buffer: Buffer.from('NOT_A_PDF') } },
    {},
    (err) => {
      capturedErr = err;
    }
  );
  assert.equal(capturedErr?.code, 'INVALID_PDF_FILE');
  assert.equal(capturedErr?.statusCode, 400);
});
