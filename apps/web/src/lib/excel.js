import { apiDownloadBlob, apiUpload } from '../services/apiClient.js';

/**
 * Preserve original Excel row numbers when provided by the API,
 * falling back to 1-based index only if absent.
 *
 * @param {Array<Record<string, unknown>>} rows - Parsed rows from spreadsheet API.
 * @returns {Array<Record<string, unknown>>} Normalized rows with integer `_rowNumber`.
 */
export function normalizeExcelRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((row, idx) => ({
    ...row,
    _rowNumber: Number.isInteger(row?._rowNumber) ? row._rowNumber : idx + 1,
  }));
}

/**
 * Upload an .xlsx or .csv file to any spreadsheet endpoint using multipart FormData.
 *
 * @param {string} endpoint - API route (e.g. '/pdf/excel/parse' or '/contacts/import/validate').
 * @param {File|Blob} file - Selected spreadsheet file.
 * @param {Object} [options]
 * @param {number|null} [options.headerRow=null] - Optional 1-based header row override (1..100).
 * @param {string|null} [options.idempotencyKey=null] - Optional Idempotency-Key header value.
 * @param {AbortSignal|null} [options.signal=null] - Optional AbortSignal to cancel upload/validation.
 * @returns {Promise<Record<string, unknown>>} Parsed `res.data` payload.
 */
export async function uploadSpreadsheetFile(
  endpoint,
  file,
  { headerRow = null, idempotencyKey = null, signal = null } = {}
) {
  if (process.env.NODE_ENV !== 'production') {
    if (!endpoint || typeof endpoint !== 'string') {
      throw new Error('uploadSpreadsheetFile: endpoint must be a non-empty string');
    }
    if (!file) {
      throw new Error('uploadSpreadsheetFile: file is required');
    }
  }
  const fd = new FormData();
  fd.append('file', file);
  if (headerRow) {
    fd.append('headerRow', String(headerRow));
  }
  const res = await apiUpload(endpoint, fd, {
    auth: true,
    ...(idempotencyKey ? { idempotencyKey } : {}),
    ...(signal ? { signal } : {}),
  });
  return res?.data || {};
}

/**
 * Upload an .xlsx or .csv file to /pdf/excel/parse with optional headerRow override.
 *
 * @param {File|Blob} file - Selected spreadsheet file.
 * @param {Object} [options]
 * @param {number|null} [options.headerRow=null] - Optional 1-based header row override.
 * @returns {Promise<Record<string, unknown>>} Normalized spreadsheet data with `rows`.
 */
export async function uploadAndParseExcel(file, { headerRow = null } = {}) {
  const data = await uploadSpreadsheetFile('/pdf/excel/parse', file, { headerRow });
  return {
    ...data,
    rows: normalizeExcelRows(data.rows),
  };
}

/**
 * Download a sample spreadsheet from an API endpoint and trigger browser download.
 *
 * @param {string} endpoint - API route returning an .xlsx binary blob.
 * @param {Object} [options]
 * @param {'GET'|'POST'} [options.method='GET'] - HTTP method.
 * @param {Record<string, unknown>|null} [options.body=null] - Optional JSON body for POST.
 * @param {string} [options.filename='sample-template.xlsx'] - Downloaded file name.
 * @returns {Promise<void>}
 */
export async function downloadSpreadsheetSample(
  endpoint,
  { method = 'GET', body = null, filename = 'sample-template.xlsx' } = {}
) {
  if (process.env.NODE_ENV !== 'production' && (!endpoint || typeof endpoint !== 'string')) {
    throw new Error('downloadSpreadsheetSample: endpoint must be a non-empty string');
  }
  const blob = await apiDownloadBlob(endpoint, { method, auth: true, body });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Inspects a message template for both:
 * - malformed / unclosed placeholders (e.g. "{ booth", "{booth", "{}", "booth}")
 * - valid-syntax placeholders that do not match any Excel column
 *
 * @param {string} messageText - Raw template message body.
 * @param {string[]} [columns=[]] - Available spreadsheet header names.
 * @returns {{ malformedTokens: string[], missingTags: string[] }}
 */
export function findPlaceholderIssues(messageText, columns = []) {
  const text = String(messageText || '');
  const malformedTokens = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    if (ch === '{') {
      const nextClose = text.indexOf('}', i + 1);
      const nextOpen = text.indexOf('{', i + 1);
      if (nextClose === -1 || (nextOpen !== -1 && nextOpen < nextClose)) {
        const snippet = text.slice(i, Math.min(text.length, i + 20)).split(/\r?\n/)[0];
        malformedTokens.push(snippet);
        i += 1;
      } else {
        const inner = text.slice(i + 1, nextClose);
        if (!/^[a-zA-Z0-9_ ]+$/.test(inner) || !inner.trim()) {
          malformedTokens.push(text.slice(i, nextClose + 1));
        }
        i = nextClose + 1;
      }
    } else if (ch === '}') {
      const start = Math.max(0, i - 12);
      malformedTokens.push(text.slice(start, i + 1).trim());
      i += 1;
    } else {
      i += 1;
    }
  }

  const colSet = new Set((columns || []).map((c) => String(c).trim().toLowerCase()));
  const missingTags = !columns?.length
    ? []
    : Array.from(
        new Set([...text.matchAll(/\{([a-zA-Z0-9_ ]+)\}/g)].map((m) => m[1]))
      ).filter((t) => !colSet.has(String(t).trim().toLowerCase()));

  return {
    malformedTokens: Array.from(new Set(malformedTokens)),
    missingTags,
  };
}
