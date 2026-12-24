import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findPlaceholderIssues,
  normalizeExcelRows,
  uploadSpreadsheetFile,
} from '../../web/src/lib/excel.js';

test('normalizeExcelRows preserves original Excel _rowNumber and falls back to 1-based index', () => {
  assert.deepEqual(normalizeExcelRows(null), []);
  const rows = normalizeExcelRows([
    { _rowNumber: 6, name: 'Aarav' },
    { name: 'Diya' },
  ]);
  assert.deepEqual(rows, [
    { _rowNumber: 6, name: 'Aarav' },
    { _rowNumber: 2, name: 'Diya' },
  ]);
});

test('findPlaceholderIssues catches malformed braces and missing columns', () => {
  const valid = findPlaceholderIssues('Hi {First name}', ['First name', 'phone']);
  assert.deepEqual(valid, { malformedTokens: [], missingTags: [] });

  const malformed = findPlaceholderIssues('Hi { booth', ['booth']);
  assert.ok(malformed.malformedTokens.length >= 1);

  const emptyBrace = findPlaceholderIssues('Hi {}', ['booth']);
  assert.deepEqual(emptyBrace.malformedTokens, ['{}']);

  const missing = findPlaceholderIssues('Hi {First name} {unknown_col}', ['First name']);
  assert.deepEqual(missing.malformedTokens, []);
  assert.deepEqual(missing.missingTags, ['unknown_col']);
});

test('uploadSpreadsheetFile validates inputs in dev and forwards file + headerRow', async () => {
  await assert.rejects(
    () => uploadSpreadsheetFile('', new Blob(['a'])),
    /endpoint must be a non-empty string/
  );
  await assert.rejects(
    () => uploadSpreadsheetFile('/pdf/excel/parse', null),
    /file is required/
  );

  const originalFetch = global.fetch;
  let capturedBody = null;
  global.fetch = async (_url, init) => {
    capturedBody = init.body;
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ success: true, data: { headerRow: 5, rowCount: 3 } }),
    };
  };

  try {
    const out = await uploadSpreadsheetFile('/pdf/excel/parse', new Blob(['test']), { headerRow: 5 });
    assert.equal(out.headerRow, 5);
    assert.equal(out.rowCount, 3);
    assert.equal(capturedBody.get('headerRow'), '5');
  } finally {
    global.fetch = originalFetch;
  }
});
