import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import { normalizeWhatsappDigits } from '../modules/whatsapp/whatsappProvider.adapter.js';

const HEADER_HINT_KEYWORDS = new Set([
  'name',
  'first_name',
  'middle_name',
  'last_name',
  'full_name',
  'guest_name',
  'voter_name',
  'mobile',
  'mobile_number',
  'phone',
  'phone_number',
  'whatsapp',
  'whatsapp_number',
  'number',
  'email',
  'ward',
  'booth',
  'booth_number',
  'voting_location',
  'city',
  'address',
  'status',
  'group',
  'note',
  'custom_note',
  'roll',
  'age',
  'date',
  'id',
]);

const MOBILE_HEADER_KEYWORDS = new Set([
  'mobile',
  'mobile_number',
  'mob',
  'phone',
  'phone_number',
  'whatsapp',
  'whatsapp_number',
  'contact_number',
  'tel',
  'telephone',
  'cell',
]);

/** Normalize a spreadsheet header/field name to snake_case for matching. */
export function normalizeHeader(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Safely extract trimmed text from an ExcelJS cell (plain, richText, formula, or numeric). */
export function extractCellText(cell) {
  if (!cell) return '';
  if (cell.isMerged && cell.master && cell.master !== cell) {
    return '';
  }
  const raw = cell.value;
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return '';
    return Number.isInteger(raw) ? String(raw) : String(raw);
  }
  if (raw instanceof Date) {
    return raw.toISOString();
  }
  if (typeof raw === 'object') {
    if (Array.isArray(raw.richText)) {
      return raw.richText.map((part) => part?.text || '').join('').trim();
    }
    if (raw.result !== undefined && raw.result !== null) {
      return String(raw.result).trim();
    }
    if (raw.text !== undefined && raw.text !== null) {
      return String(raw.text).trim();
    }
  }
  const textVal = typeof cell.text === 'string' ? cell.text.trim() : '';
  return textVal || String(raw).trim();
}

function isNumericOrDateLike(val) {
  if (val instanceof Date) return true;
  if (typeof val === 'number') return true;
  const s = String(val ?? '').trim();
  if (!s) return false;
  if (/^[+-]?[\d\s,.-]+$/.test(s) && /\d/.test(s)) return true;
  if (/^\d{4}-\d{2}-\d{2}/.test(s) || /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(s)) return true;
  return false;
}

/**
 * Pure header-row detector operating on normalized row descriptors:
 * [{ rowNumber, cells: [{ colNumber, text, rawValue? }] }]
 */
export function detectHeaderRow(rows, { knownFields = [], headerRowOverride = null } = {}) {
  const nonEmptyRows = (rows || []).filter((r) => Array.isArray(r?.cells) && r.cells.length > 0);
  if (nonEmptyRows.length === 0) return null;

  const knownSet = new Set([
    ...HEADER_HINT_KEYWORDS,
    ...(knownFields || []).map((f) => normalizeHeader(f)).filter(Boolean),
  ]);

  let chosen = null;
  let detectedAutomatically = true;

  if (Number.isInteger(headerRowOverride) && headerRowOverride >= 1) {
    chosen = nonEmptyRows.find((r) => r.rowNumber === headerRowOverride) || null;
    if (!chosen) return null;
    detectedAutomatically = false;
  } else {
    const scanRows = nonEmptyRows.slice(0, 30);
    const hasAnyMultiColRow = scanRows.some((r) => r.cells.length >= 2);
    const first = scanRows[0];

    // Backward-compatible fast path: if row 1 is non-blank, has >=2 non-empty cells,
    // mostly text, unique values, and is not beaten by a much stronger header row, pick row 1.
    const scoreCandidate = (candidate, idx) => {
      const colCount = candidate.cells.length;
      if (colCount === 1 && hasAnyMultiColRow) {
        return -1000;
      }
      const textCells = candidate.cells.filter((c) => !isNumericOrDateLike(c.rawValue ?? c.text)).length;
      const textShare = textCells / colCount;
      const uniqueNorms = new Set(candidate.cells.map((c) => normalizeHeader(c.text)).filter(Boolean));
      const uniqueShare = uniqueNorms.size / colCount;
      const hintMatches = candidate.cells.filter((c) => {
        const n = normalizeHeader(c.text);
        return knownSet.has(n) || n.includes('name') || n.includes('phone') || n.includes('mobile');
      }).length;

      let score = colCount * 10 + textShare * 20 + uniqueShare * 15 + hintMatches * 12;

      const nextRow = scanRows[idx + 1];
      if (nextRow) {
        const diff = Math.abs(nextRow.cells.length - colCount);
        if (nextRow.cells.length >= 2 && diff <= 2) {
          score += 15;
        }
      }
      return score;
    };

    const firstTextCount = first.cells.filter((c) => !isNumericOrDateLike(c.rawValue ?? c.text)).length;
    const firstUniqueCount = new Set(first.cells.map((c) => normalizeHeader(c.text)).filter(Boolean)).size;
    const row1Qualifies =
      first.rowNumber === 1 &&
      first.cells.length >= 2 &&
      firstTextCount / first.cells.length >= 0.5 &&
      firstUniqueCount / first.cells.length >= 0.8;

    if (row1Qualifies) {
      chosen = first;
    } else {
      let bestIdx = 0;
      let bestScore = -Infinity;
      for (let i = 0; i < scanRows.length; i += 1) {
        const s = scoreCandidate(scanRows[i], i);
        if (s > bestScore) {
          bestScore = s;
          bestIdx = i;
        }
      }
      chosen = scanRows[bestIdx];
      // All-numeric headerless file fallback to row 1
      if (chosen.rowNumber === 1 && firstTextCount === 0) {
        detectedAutomatically = true;
      }
    }
  }

  const seenNorms = new Map();
  const columns = [];
  const colIndexes = [];

  chosen.cells.forEach(({ colNumber, text }) => {
    const clean = String(text ?? '').trim();
    if (!clean) return;
    const baseNorm = normalizeHeader(clean) || `col_${colNumber}`;
    const count = (seenNorms.get(baseNorm) || 0) + 1;
    seenNorms.set(baseNorm, count);
    const headerName = count === 1 ? clean : `${clean}_${count}`;
    const norm = count === 1 ? baseNorm : `${baseNorm}_${count}`;
    columns.push(headerName);
    colIndexes.push({ colNumber, headerName, norm, raw: clean });
  });

  const skippedRows = nonEmptyRows
    .filter((r) => r.rowNumber < chosen.rowNumber)
    .slice(0, 5)
    .map((r) => ({
      rowNumber: r.rowNumber,
      preview: r.cells.map((c) => c.text).join(' | ').slice(0, 120),
    }));

  return {
    headerRowNumber: chosen.rowNumber,
    detectedAutomatically,
    skippedRows,
    columns,
    colIndexes,
  };
}

/**
 * Detects the mobile/phone column: first by header alias, otherwise by >=70% valid phone values.
 */
export function detectMobileColumn(colIndexes, dataRows) {
  if (!Array.isArray(colIndexes) || colIndexes.length === 0) return null;

  const byHeader = colIndexes.find(
    (c) =>
      MOBILE_HEADER_KEYWORDS.has(c.norm) ||
      c.norm.includes('mobile') ||
      c.norm.includes('phone') ||
      c.norm.includes('whatsapp')
  );
  if (byHeader) return byHeader.headerName;

  const sample = (dataRows || []).slice(0, 50);
  if (sample.length === 0) return null;

  let bestCol = null;
  let bestRate = 0;

  for (const col of colIndexes) {
    let nonEmpty = 0;
    let validPhones = 0;
    for (const row of sample) {
      const val = String(row[col.headerName] ?? '').trim();
      if (!val) continue;
      nonEmpty += 1;
      const normalized = normalizeWhatsappDigits(val, '91');
      if (/^[0-9]{10,15}$/.test(normalized)) {
        validPhones += 1;
      }
    }
    if (nonEmpty > 0) {
      const rate = validPhones / nonEmpty;
      if (rate >= 0.7 && rate > bestRate) {
        bestRate = rate;
        bestCol = col.headerName;
      }
    }
  }

  return bestCol;
}

/**
 * Extracts non-empty rows from an ExcelJS Worksheet and detects the header row.
 */
export function detectSpreadsheetHeaderRow(sheet, options = {}) {
  if (!sheet || sheet.rowCount < 1) return null;
  const maxScan = Math.min(sheet.rowCount, Math.max(30, Number(options.headerRowOverride || 0) + 5));
  const rowDescriptors = [];

  for (let r = 1; r <= maxScan; r += 1) {
    const row = sheet.getRow(r);
    const cells = [];
    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const text = extractCellText(cell);
      if (text) {
        cells.push({ colNumber, text, rawValue: cell.value });
      }
    });
    if (cells.length > 0) {
      rowDescriptors.push({ rowNumber: r, cells });
    }
  }

  return detectHeaderRow(rowDescriptors, options);
}

/**
 * Loads either an .xlsx workbook or a UTF-8 .csv file (stripping BOM & normalizing CRLF)
 * into an ExcelJS Worksheet.
 */
export async function loadSpreadsheetWorksheet(buffer, filename = '') {
  const workbook = new ExcelJS.Workbook();
  const isCsv =
    String(filename || '').toLowerCase().endsWith('.csv') ||
    (buffer && buffer.slice(0, 2).toString('ascii') !== 'PK');

  if (isCsv) {
    let text = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer || '');
    if (text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1);
    }
    text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    return workbook.csv.read(Readable.from([Buffer.from(text, 'utf8')]));
  }

  await workbook.xlsx.load(buffer);
  return workbook.worksheets.find((ws) => ws && ws.rowCount > 0) || workbook.worksheets[0];
}
