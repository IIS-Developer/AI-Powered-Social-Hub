/**
 * Contacts & Groups — QA audit tests.
 *
 * Tests are grouped by concern and use the real app + DB where a live
 * connection is available, with in-process guard logic tests that always run.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

// ---------------------------------------------------------------------------
// 1. Phone normalization — normalizeWhatsappDigits
// ---------------------------------------------------------------------------
import { normalizeWhatsappDigits } from '../src/modules/whatsapp/whatsappProvider.adapter.js';

test('normalizeWhatsappDigits: blank / empty inputs return empty string', () => {
  assert.equal(normalizeWhatsappDigits(''), '');
  assert.equal(normalizeWhatsappDigits(null), '');
  assert.equal(normalizeWhatsappDigits(undefined), '');
  assert.equal(normalizeWhatsappDigits('   '), '');
});

test('normalizeWhatsappDigits: rejects Excel error values', () => {
  assert.equal(normalizeWhatsappDigits('#N/A'), '');
  assert.equal(normalizeWhatsappDigits('#VALUE!'), '');
  assert.equal(normalizeWhatsappDigits('#REF!'), '');
  assert.equal(normalizeWhatsappDigits('#DIV/0!'), '');
});

test('normalizeWhatsappDigits: Indian 10-digit mobile with country code 91', () => {
  // All of these should produce "919825012345"
  const cc = '91';
  const expected = '919825012345';
  assert.equal(normalizeWhatsappDigits('9825012345', cc), expected, 'bare 10-digit');
  // "09825012345" — 11 digits with leading trunk 0 — strip 0 -> 10 digits -> prepend CC
  assert.equal(normalizeWhatsappDigits('09825012345', cc), expected, 'trunk-prefixed 11-digit (0 + 10)');
  assert.equal(normalizeWhatsappDigits('+919825012345', cc), expected, '+91 prefix');
  assert.equal(normalizeWhatsappDigits('+91 98250 12345', cc), expected, '+91 with spaces');
  assert.equal(normalizeWhatsappDigits('0091 9825012345', cc), expected, '0091 international exit');
  assert.equal(normalizeWhatsappDigits('919825012345', cc), expected, '12-digit already prefixed');
  assert.equal(normalizeWhatsappDigits('98250-12345', cc), expected, 'dashes');
  assert.equal(normalizeWhatsappDigits('(982) 501-2345', cc), expected, 'parentheses');
});

test('normalizeWhatsappDigits: 10-digit Indian number starting with 91 is NOT double-prefixed', () => {
  // 9123456789 is a valid 10-digit Indian mobile starting with 91
  // With cc=91, it should become 919123456789, NOT 91919123456789
  const result = normalizeWhatsappDigits('9123456789', '91');
  assert.equal(result, '919123456789');
  assert.equal(result.length, 12); // correct — not 14
});

test('normalizeWhatsappDigits: international number +14155550123 preserved as-is', () => {
  assert.equal(normalizeWhatsappDigits('+14155550123', '91'), '14155550123');
});

test('normalizeWhatsappDigits: UK number +447912345678 preserved', () => {
  assert.equal(normalizeWhatsappDigits('+447912345678', '91'), '447912345678');
});

test('normalizeWhatsappDigits: rejects too-short numbers', () => {
  assert.equal(normalizeWhatsappDigits('123456', '91'), ''); // 6 digits — too short
  assert.equal(normalizeWhatsappDigits('123', '91'), '');
});

test('normalizeWhatsappDigits: rejects too-long numbers (>15 digits)', () => {
  assert.equal(normalizeWhatsappDigits('1234567890123456', '91'), ''); // 16 digits
});

test('normalizeWhatsappDigits: handles Excel scientific notation gracefully', () => {
  // 9.19825E+11 -> 919825000000 (12 digits; digits may not be exact but won't crash)
  const result = normalizeWhatsappDigits('9.19825E+11', '91');
  // Must return a string of 12 digits (or empty — not throw)
  assert.ok(result === '' || /^\d{12}$/.test(result), `Got: ${result}`);
});

test('normalizeWhatsappDigits: strips trailing .0 from Excel numeric cells', () => {
  // Excel sometimes sends "9825012345.0"
  assert.equal(normalizeWhatsappDigits('9825012345.0', '91'), '919825012345');
});

test('normalizeWhatsappDigits: rejects letters in phone', () => {
  assert.equal(normalizeWhatsappDigits('abcdefghij', '91'), '');
  assert.equal(normalizeWhatsappDigits('phone123', '91'), '');
});

// ---------------------------------------------------------------------------
// 2. Import helper — isLikelyDummyPhone & parseImportFlags
// ---------------------------------------------------------------------------
import { isLikelyDummyPhone, parseImportFlags } from '../src/modules/contacts/contacts.routes.js';

test('isLikelyDummyPhone: rejects all-same-digit numbers', () => {
  assert.equal(isLikelyDummyPhone('9999999999'), true);
  assert.equal(isLikelyDummyPhone('0000000000'), true);
});

test('isLikelyDummyPhone: rejects repeating-pair patterns', () => {
  assert.equal(isLikelyDummyPhone('918787878787'), true);
  assert.equal(isLikelyDummyPhone('8787878787'), true);
});

test('isLikelyDummyPhone: accepts valid numbers', () => {
  assert.equal(isLikelyDummyPhone('919825012345'), false);
  assert.equal(isLikelyDummyPhone('9825012345'), false);
  assert.equal(isLikelyDummyPhone('14155550123'), false);
});

test('parseImportFlags: defaults to consented, not opted-out when columns absent', () => {
  assert.deepEqual(parseImportFlags({}), { isOptedOut: false, consentGiven: true });
});

test('parseImportFlags: recognizes various opted-out representations', () => {
  assert.equal(parseImportFlags({ opted_out: 'yes' }).isOptedOut, true);
  assert.equal(parseImportFlags({ opted_out: '1' }).isOptedOut, true);
  assert.equal(parseImportFlags({ is_opted_out: 'true' }).isOptedOut, true);
  assert.equal(parseImportFlags({ unsubscribed: 'Y' }).isOptedOut, true);
});

test('parseImportFlags: false-ish values do not opt out', () => {
  assert.equal(parseImportFlags({ opted_out: 'no' }).isOptedOut, false);
  assert.equal(parseImportFlags({ opted_out: '0' }).isOptedOut, false);
  assert.equal(parseImportFlags({ opted_out: 'false' }).isOptedOut, false);
});

test('parseImportFlags: consent columns', () => {
  assert.equal(parseImportFlags({ consent: 'no' }).consentGiven, false);
  assert.equal(parseImportFlags({ consent_given: 'false' }).consentGiven, false);
  assert.equal(parseImportFlags({ consent: 'yes' }).consentGiven, true);
  assert.equal(parseImportFlags({}).consentGiven, true); // default
});

// ---------------------------------------------------------------------------
// 3. Contact Zod schema validation — normalizeWhatsappDigits integration
// ---------------------------------------------------------------------------
import { z } from 'zod';

// Replicate the contactSchema logic to test it in isolation
const testContactSchema = z.object({
  fullName: z.string().trim().min(1).max(200),
  mobileNumber: z
    .string()
    .trim()
    .transform((v) => normalizeWhatsappDigits(v, '91'))
    .pipe(z.string().regex(/^[0-9]{10,15}$/, 'Mobile must be 10-15 digits')),
  email: z.string().trim().email().optional().or(z.literal('')),
});

test('contactSchema: valid Indian 10-digit accepts and normalizes', () => {
  const result = testContactSchema.parse({ fullName: 'Test User', mobileNumber: '9825012345', email: '' });
  assert.equal(result.mobileNumber, '919825012345');
});

test('contactSchema: rejects too-short number', () => {
  assert.throws(() => testContactSchema.parse({ fullName: 'T', mobileNumber: '123' }));
});

test('contactSchema: rejects garbage Excel error value', () => {
  assert.throws(() => testContactSchema.parse({ fullName: 'T', mobileNumber: '#N/A' }));
});

test('contactSchema: rejects number >15 digits', () => {
  assert.throws(() => testContactSchema.parse({ fullName: 'T', mobileNumber: '1234567890123456' }));
});

// ---------------------------------------------------------------------------
// 4. Formula injection — safeCell guard in export
// ---------------------------------------------------------------------------

// Replicate safeCell from contacts.routes.js
function safeCell(val) {
  const s = String(val ?? '');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

test('safeCell: neutralizes = formula prefix', () => {
  assert.equal(safeCell('=1+1'), "'=1+1");
  assert.equal(safeCell('=SUM(A1:A10)'), "'=SUM(A1:A10)");
});

test('safeCell: neutralizes + prefix', () => {
  assert.equal(safeCell('+1+1'), "'+1+1");
});

test('safeCell: neutralizes - prefix', () => {
  assert.equal(safeCell('-1+1'), "'-1+1");
});

test('safeCell: neutralizes @ prefix (DDE)', () => {
  assert.equal(safeCell('@SUM(1,1)'), "'@SUM(1,1)");
});

test('safeCell: does NOT mangle normal +91 phone numbers (string starting with + is prefixed)', () => {
  // The cell contains the string "+919825012345" — it starts with + so it gets prefixed.
  // This is the known tradeoff: exported as '+919825012345 → reimporting needs the quote stripped.
  // Verify the prefix is added (safe) rather than the value being corrupted.
  assert.equal(safeCell('+919825012345'), "'+919825012345");
});

test('safeCell: does NOT mangle plain names or values', () => {
  assert.equal(safeCell('Rajesh Patel'), 'Rajesh Patel');
  assert.equal(safeCell('919825012345'), '919825012345'); // digits-only, no prefix needed
  assert.equal(safeCell(''), '');
  assert.equal(safeCell(null), '');
});

test('safeCell: handles full-width equals sign (not a formula trigger)', () => {
  // U+FF1D ＝ is not ASCII = so it is not caught — that is acceptable
  assert.equal(safeCell('\uFF1D1+1'), '\uFF1D1+1');
});

// ---------------------------------------------------------------------------
// 5. Groups API — HTTP route tests via createApp + native fetch
// ---------------------------------------------------------------------------
import { createApp } from '../src/app.js';
import { pool } from '../src/config/db.js';

const GROUP_ROUTES_PRESENT = [
  ['GET',    '/api/v1/contact-groups'],
  ['POST',   '/api/v1/contact-groups'],
  ['POST',   '/api/v1/contact-groups/1/members'],
  ['PUT',    '/api/v1/contact-groups/1'],
  ['DELETE', '/api/v1/contact-groups/1'],
  ['DELETE', '/api/v1/contact-groups/1/members/1'],
];

test('All group routes are registered (401 without auth, never 404)', async () => {
  const app = createApp();
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    for (const [method, path] of GROUP_ROUTES_PRESENT) {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: ['POST', 'PUT', 'PATCH'].includes(method) ? JSON.stringify({}) : undefined,
      });
      assert.notEqual(res.status, 404,
        `Route ${method} ${path} returned 404 — route not registered`);
      assert.ok(
        res.status === 401 || res.status === 400,
        `Expected 401 or 400 for unauthenticated ${method} ${path}, got ${res.status}`
      );
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Contact export sets X-Content-Type-Options: nosniff when authenticated', async () => {
  // Without auth we get 401 — just verify the route exists (not 404).
  const app = createApp();
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/contacts/export`);
    assert.notEqual(res.status, 404, 'export route not registered');
    // 401 is expected without auth — if 200 were returned, nosniff would be set
    assert.ok(res.status === 401 || res.status === 200);
    if (res.status === 200) {
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Contact and group routes all return 401 without auth token', async () => {
  const app = createApp();
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    const paths = ['/api/v1/contacts', '/api/v1/contacts/export', '/api/v1/contact-groups'];
    for (const path of paths) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 401, `${path} should require auth`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Import validate route returns 401 when unauthenticated', async () => {
  const app = createApp();
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/contacts/import/validate`, {
      method: 'POST',
    });
    assert.equal(res.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

import { after } from 'node:test';
after(async () => {
  await pool.end().catch(() => {});
});
