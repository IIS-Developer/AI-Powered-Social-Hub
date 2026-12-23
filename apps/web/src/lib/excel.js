import { apiUpload } from '../services/apiClient';

/**
 * Preserve original Excel row numbers when provided by the API,
 * falling back to 1-based index only if absent.
 */
export function normalizeExcelRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((row, idx) => ({
    ...row,
    _rowNumber: Number.isInteger(row?._rowNumber) ? row._rowNumber : idx + 1,
  }));
}

/**
 * Upload an .xlsx or .csv file to /pdf/excel/parse with optional headerRow override.
 */
export async function uploadAndParseExcel(file, { headerRow = null } = {}) {
  const fd = new FormData();
  fd.append('file', file);
  if (headerRow) {
    fd.append('headerRow', String(headerRow));
  }
  const res = await apiUpload('/pdf/excel/parse', fd, { auth: true });
  const data = res?.data || {};
  return {
    ...data,
    rows: normalizeExcelRows(data.rows),
  };
}

/**
 * Inspects a message template for both:
 * - malformed / unclosed placeholders (e.g. "{ booth", "{booth", "{}", "booth}")
 * - valid-syntax placeholders that do not match any Excel column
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
