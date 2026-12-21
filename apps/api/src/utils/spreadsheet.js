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
  return workbook.worksheets[0];
}
