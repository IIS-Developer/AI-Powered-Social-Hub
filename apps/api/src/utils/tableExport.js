import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import ExcelJS from 'exceljs';
import { findBrowserBinary } from '../modules/pdf-generation/pdfRenderer.service.js';
import { AppError } from './appError.js';

const execFileAsync = promisify(execFile);
const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const FORBIDDEN_COL_RE = /(password|secret|token|cookie|encryption_key|hash)/i;

/**
 * CWE-1236 formula-injection neutralization for Excel/CSV cells.
 */
export function safeExcelCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  const s = String(value);
  return FORMULA_PREFIX_RE.test(s) ? `'${s}` : s;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function sanitizeExportColumns(columns = []) {
  return (Array.isArray(columns) ? columns : [])
    .filter((c) => c && c.key && !FORBIDDEN_COL_RE.test(String(c.key)))
    .map((c) => ({
      key: String(c.key),
      header: String(c.header || c.title || c.key),
    }));
}

export async function buildExcelBuffer({ title = 'Export', columns = [], rows = [] }) {
  const safeCols = sanitizeExportColumns(columns);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'AI Powered Social Hub';
  workbook.created = new Date();

  const sheetName = String(title || 'Export').replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Export';
  const sheet = workbook.addWorksheet(sheetName, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  sheet.columns = safeCols.map((col) => {
    const maxCellLen = rows.reduce((max, r) => {
      const len = String(r?.[col.key] ?? '').length;
      return len > max ? len : max;
    }, col.header.length);
    return {
      header: col.header,
      key: col.key,
      width: Math.min(48, Math.max(12, maxCellLen + 4)),
    };
  });

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FF1E293B' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFF1F5F9' },
  };
  headerRow.alignment = { vertical: 'middle' };
  headerRow.height = 24;

  for (const row of rows) {
    const record = {};
    for (const col of safeCols) {
      record[col.key] = safeExcelCell(row?.[col.key]);
    }
    sheet.addRow(record);
  }

  const buf = await workbook.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function buildPdfBuffer({ title = 'Export', subtitle = '', columns = [], rows = [] }) {
  const browserPath = await findBrowserBinary();
  if (!browserPath) {
    throw new AppError('PDF export engine is unavailable on this server. Using browser print fallback.', {
      statusCode: 503,
      code: 'PDF_EXPORT_UNAVAILABLE',
    });
  }

  const safeCols = sanitizeExportColumns(columns);
  const headHtml = safeCols.map((c) => `<th>${escapeHtml(c.header)}</th>`).join('');
  const bodyHtml = rows
    .map(
      (r) =>
        `<tr>${safeCols
          .map((c) => `<td>${escapeHtml(r?.[c.key] ?? '')}</td>`)
          .join('')}</tr>`
    )
    .join('');

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  @page { size: A4 landscape; margin: 12mm; }
  body {
    font-family: "Noto Sans", "Noto Sans Devanagari", "Noto Sans Gujarati", "Segoe UI", Arial, sans-serif;
    color: #1e293b;
    font-size: 10.5px;
    margin: 0;
  }
  .header { margin-bottom: 10px; border-bottom: 1.5px solid #cbd5e1; padding-bottom: 6px; }
  .title { font-size: 16px; font-weight: 700; margin: 0 0 2px 0; }
  .subtitle { font-size: 11px; color: #64748b; margin: 0; }
  table { width: 100%; border-collapse: collapse; table-layout: auto; }
  th, td { border: 1px solid #e2e8f0; padding: 5px 7px; text-align: left; vertical-align: top; word-break: break-word; }
  th { background: #f8fafc; font-weight: 700; color: #0f172a; }
  tr:nth-child(even) td { background: #fcfcfd; }
</style>
</head>
<body>
  <div class="header">
    <div class="title">${escapeHtml(title)}</div>
    ${subtitle ? `<div class="subtitle">${escapeHtml(subtitle)}</div>` : ''}
  </div>
  <table>
    <thead><tr>${headHtml}</tr></thead>
    <tbody>${bodyHtml}</tbody>
  </table>
</body>
</html>`;

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sh-export-'));
  const htmlPath = path.join(tmpDir, `${crypto.randomUUID()}.html`);
  const pdfPath = path.join(tmpDir, `${crypto.randomUUID()}.pdf`);
  try {
    await fs.writeFile(htmlPath, html, 'utf8');
    await execFileAsync(
      browserPath,
      [
        '--headless',
        '--disable-gpu',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        `--print-to-pdf=${pdfPath}`,
        '--no-pdf-header-footer',
        `file://${htmlPath}`,
      ],
      { timeout: 25_000 }
    );
    return await fs.readFile(pdfPath);
  } catch {
    throw new AppError('PDF export timed out or is unavailable. Using browser print fallback.', {
      statusCode: 503,
      code: 'PDF_EXPORT_UNAVAILABLE',
    });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
