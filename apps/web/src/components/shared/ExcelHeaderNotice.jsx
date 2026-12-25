'use client';

import React from 'react';
import { Alert, Select, Typography } from 'antd';

const { Text } = Typography;

/**
 * Compact notice shown after Excel/CSV upload displaying the detected header row,
 * skipped leading rows, a Select to override headerRow, and an optional mobile column selector.
 */
function ExcelHeaderNotice({
  headerRow = 1,
  skippedRows = [],
  headers = [],
  mobileColumn = null,
  onChangeHeaderRow,
  onChangeMobileColumn,
  loading = false,
}) {
  if (!headerRow) return null;

  const skippedCount = Array.isArray(skippedRows) ? skippedRows.length : 0;
  const skippedLabel =
    skippedCount === 1
      ? ` (row ${skippedRows[0].rowNumber} skipped)`
      : skippedCount > 1
        ? ` (rows ${skippedRows[0].rowNumber}–${skippedRows[skippedCount - 1].rowNumber} skipped)`
        : '';

  const maxOpt = Math.max(15, Number(headerRow) + 5);
  const headerOptions = Array.from({ length: maxOpt }, (_, i) => ({
    value: i + 1,
    label: `Row ${i + 1}`,
  }));

  const mobileOptions = (headers || []).map((h) => ({
    value: h,
    label: h,
  }));

  return (
    <Alert
      type="info"
      showIcon
      style={{ padding: '10px 14px', marginTop: 8, marginBottom: 8 }}
      message={
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
          <Text style={{ fontSize: 12.5 }}>
            Header found on <strong>row {headerRow}</strong>
            {skippedLabel}
          </Text>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            {onChangeHeaderRow && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                  Header row:
                </Text>
                <Select
                  size="small"
                  value={headerRow}
                  options={headerOptions}
                  loading={loading}
                  disabled={loading}
                  onChange={(val) => onChangeHeaderRow(val)}
                  style={{ minWidth: 112 }}
                  aria-label="Override header row"
                />
              </div>
            )}
            {onChangeMobileColumn && mobileOptions.length > 0 && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                  Mobile column:
                </Text>
                <Select
                  size="small"
                  allowClear
                  placeholder="Auto"
                  value={mobileColumn || undefined}
                  options={mobileOptions}
                  onChange={(val) => onChangeMobileColumn(val || null)}
                  style={{ minWidth: 140 }}
                  aria-label="Select mobile column"
                />
              </div>
            )}
          </div>
        </div>
      }
    />
  );
}

export default React.memo(ExcelHeaderNotice);
