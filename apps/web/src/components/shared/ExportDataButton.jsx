'use client';

import React, { useState } from 'react';
import { DownloadOutlined, FileExcelOutlined, FilePdfOutlined } from '@ant-design/icons';
import { Button, Dropdown } from 'antd';
import IconActionButton from './IconActionButton';
import { apiDownloadBlob } from '../../services/apiClient';
import { notifyApiError, notifyWarning } from '../../lib/notify';

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function printFallback({ title, subtitle, columns, rows }) {
  if (typeof document === 'undefined') return;
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const head = columns.map((c) => `<th>${escapeHtml(c.header || c.title || c.key)}</th>`).join('');
  const body = rows
    .map((r) => `<tr>${columns.map((c) => `<td>${escapeHtml(r?.[c.key] ?? '')}</td>`).join('')}</tr>`)
    .join('');

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  body { font-family: "Noto Sans", "Noto Sans Devanagari", "Noto Sans Gujarati", Arial, sans-serif; font-size: 11px; color: #1e293b; }
  h2 { margin: 0 0 4px 0; font-size: 16px; }
  p { margin: 0 0 10px 0; font-size: 11px; color: #64748b; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #cbd5e1; padding: 5px 7px; text-align: left; word-break: break-word; }
  th { background: #f8fafc; font-weight: 700; }
</style>
</head>
<body>
  <h2>${escapeHtml(title)}</h2>
  ${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ''}
  <table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
</body>
</html>`;

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1000);
    }
  }, 250);
}

export default function ExportDataButton({
  filename = 'export',
  title = 'Export',
  subtitle = '',
  columns = [],
  rows = [],
  fetchRows = null,
  disabled = false,
  size = 'middle',
  iconOnly = false,
  tooltipTitle,
  tooltipDescription,
}) {
  const [exporting, setExporting] = useState(false);

  const handleExport = async (format) => {
    setExporting(true);
    try {
      const targetRows = typeof fetchRows === 'function' ? await fetchRows() : rows;
      if (!Array.isArray(targetRows) || targetRows.length === 0) {
        notifyWarning('Nothing to export', 'There are no rows matching the current view.');
        return;
      }

      const normalizedCols = columns.map((c) => ({
        key: String(c.key),
        header: String(c.header || c.title || c.key),
      }));

      try {
        const blob = await apiDownloadBlob('/exports/table', {
          method: 'POST',
          auth: true,
          body: {
            format,
            filename,
            title,
            subtitle,
            columns: normalizedCols,
            rows: targetRows.slice(0, 5000),
          },
        });
        const cleanBase = String(filename || 'export').replace(/\.(xlsx|pdf)$/i, '');
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${cleanBase}.${format}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      } catch (err) {
        if (format === 'pdf' && (err?.code === 'PDF_EXPORT_UNAVAILABLE' || err?.status === 503)) {
          printFallback({ title, subtitle, columns: normalizedCols, rows: targetRows.slice(0, 5000) });
          return;
        }
        throw err;
      }
    } catch (err) {
      notifyApiError(err);
    } finally {
      setExporting(false);
    }
  };

  const isDisabled = disabled || exporting || (typeof fetchRows !== 'function' && (!Array.isArray(rows) || rows.length === 0));

  const exportMenu = {
    items: [
      {
        key: 'xlsx',
        icon: <FileExcelOutlined />,
        label: 'Export Excel (.xlsx)',
        onClick: () => handleExport('xlsx'),
      },
      {
        key: 'pdf',
        icon: <FilePdfOutlined />,
        label: 'Export PDF',
        onClick: () => handleExport('pdf'),
      },
    ],
  };

  if (iconOnly) {
    return (
      <IconActionButton
        tone="info"
        icon={<DownloadOutlined />}
        title={tooltipTitle || `Export ${title}`}
        description={tooltipDescription || `Download the current ${title.toLowerCase()} list as Excel or PDF.`}
        disabled={isDisabled}
        disabledReason={rows?.length === 0 && typeof fetchRows !== 'function' ? 'No rows available to export.' : undefined}
        loading={exporting}
        menu={exportMenu}
      />
    );
  }

  return (
    <Dropdown disabled={isDisabled} trigger={['click']} menu={exportMenu}>
      <Button size={size} icon={<DownloadOutlined />} loading={exporting} disabled={isDisabled}>
        Export
      </Button>
    </Dropdown>
  );
}
