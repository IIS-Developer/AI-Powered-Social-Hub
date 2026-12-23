import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';

/** Normalize a spreadsheet header/field name to snake_case for matching. */
export function normalizeHeader(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const HEADER_HINT_KEYWORDS = new Set([
  'name',
  'first_name',
  'middle_name',
  'last_name',
  'full_name',
  'guest_name',
  'voter_name',
  'phone',
  'mobile',
  'mobile_number',
  'whatsapp',
  'email',
  'id',
  'booth',
  'booth_number',
  'city',
  'address',
  'status',
  'group',
  'note',
  'roll',
  'age',
  'date',
]);

/** Safely extract trimmed text from an ExcelJS cell (plain, richText, formula, or numeric). */
export function extractCellText(cell) {
  if (!cell) return '';
  const textVal = typeof cell.text === 'string' ? cell.text.trim() : '';
  if (textVal) return textVal;
  const raw = cell.value;
  if (raw === null || raw === undefined) return '';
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
  return String(raw).trim();
}

/**
 * Smartly detects the actual table header row in a worksheet, skipping
 * leading blank rows or single-cell title/banner rows (e.g. notes above a table).
 */
export function detectSpreadsheetHeaderRow(sheet, maxScanRows = 30) {
  if (!sheet || sheet.rowCount < 1) return null;
  const limit = Math.min(sheet.rowCount, maxScanRows);
  const nonEmptyRows = [];

  for (let r = 1; r <= limit; r += 1) {
    const row = sheet.getRow(r);
    const cells = [];
    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const text = extractCellText(cell);
      if (text) {
        cells.push({ colNumber, text, norm: normalizeHeader(text) });
      }
    });
    if (cells.length > 0) {
      nonEmptyRows.push({ rowNumber: r, cells });
    }
  }

  if (nonEmptyRows.length === 0) return null;

  let bestIdx = 0;
  let bestScore = -Infinity;

  for (let i = 0; i < nonEmptyRows.length; i += 1) {
    const candidate = nonEmptyRows[i];
    const colCount = candidate.cells.length;
    let score = colCount * 10;

    if (colCount === 1 && nonEmptyRows.some((other) => other.cells.length >= 2)) {
      score -= 50;
    }

    const hasHeaderKeyword = candidate.cells.some(
      (c) => HEADER_HINT_KEYWORDS.has(c.norm) || c.norm.includes('name') || c.norm.includes('phone') || c.norm.includes('mobile')
    );
    if (colCount >= 2 && hasHeaderKeyword) {
      score += 25;
    }

    const nextRow = nonEmptyRows[i + 1];
    if (nextRow && nextRow.cells.length >= 2) {
      score += 15;
    }

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  const chosen = nonEmptyRows[bestIdx];
  const seenNames = new Map();
  const columns = [];
  const colIndexes = [];

  chosen.cells.forEach(({ colNumber, text }) => {
    const count = (seenNames.get(text) || 0) + 1;
    seenNames.set(text, count);
    const headerName = count === 1 ? text : `${text} (${count})`;
    columns.push(headerName);
    colIndexes.push({ colNumber, headerName, norm: normalizeHeader(headerName), raw: text });
  });

  return {
    headerRowNumber: chosen.rowNumber,
    columns,
    colIndexes,
  };
}

/**
 * Loads either an .xlsx workbook or a UTF-8 .csv file into an ExcelJS Worksheet.
 */
export async function loadSpreadsheetWorksheet(buffer, filename = '') {
  const workbook = new ExcelJS.Workbook();
  const isCsv =
    String(filename || '').toLowerCase().endsWith('.csv') ||
    (buffer && buffer.slice(0, 2).toString('ascii') !== 'PK');

  if (isCsv) {
    return workbook.csv.read(Readable.from(buffer));
  }

  await workbook.xlsx.load(buffer);
  return workbook.worksheets.find((ws) => ws && ws.rowCount > 0) || workbook.worksheets[0];
}
