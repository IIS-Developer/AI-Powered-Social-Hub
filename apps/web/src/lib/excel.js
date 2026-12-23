import { apiUpload } from '../services/apiClient';

/**
 * Normalize parsed Excel/CSV rows so data row numbers always start from 1
 * (excluding the header row).
 */
export function normalizeExcelRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((row, idx) => ({
    ...row,
    _rowNumber: idx + 1,
  }));
}

/**
 * Upload an .xlsx or .csv file to /pdf/excel/parse and return normalized data
 * with 1-based data row numbers.
 */
export async function uploadAndParseExcel(file) {
  const fd = new FormData();
  fd.append('file', file);
  const res = await apiUpload('/pdf/excel/parse', fd, { auth: true });
  const data = res?.data || {};
  return {
    ...data,
    rows: normalizeExcelRows(data.rows),
  };
}
