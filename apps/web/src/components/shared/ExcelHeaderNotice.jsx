'use client';

import React from 'react';
import { DeleteOutlined } from '@ant-design/icons';
import { Alert, Button, Select, Typography } from 'antd';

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
  onRemove = null,
  removeDisabled = false,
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
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Text style={{ fontSize: 12.5 }}>
              Header found on <strong>row {headerRow}</strong>
              {skippedLabel}
            </Text>
            {typeof onRemove === 'function' && (
              <Button
                size="small"
                danger
                icon={<DeleteOutlined />}
                disabled={removeDisabled}
                onClick={onRemove}
              >
                Remove
              </Button>
            )}
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'auto minmax(140px, 200px)',
              gap: '8px 12px',
              alignItems: 'center',
            }}
          >
            {onChangeHeaderRow && (
              <>
                <Text type="secondary" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
                  Header row:
                </Text>
                <Select
                  size="middle"
                  value={headerRow}
                  options={headerOptions}
                  loading={loading}
                  disabled={loading}
                  onChange={(val) => onChangeHeaderRow(val)}
                  style={{ width: '100%' }}
                  aria-label="Override header row"
                />
              </>
            )}
            {onChangeMobileColumn && mobileOptions.length > 0 && (
              <>
                <Text type="secondary" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
                  Mobile column:
                </Text>
                <Select
                  size="middle"
                  allowClear
                  placeholder="Auto"
                  value={mobileColumn || undefined}
                  options={mobileOptions}
                  onChange={(val) => onChangeMobileColumn(val || null)}
                  style={{ width: '100%' }}
                  aria-label="Select mobile column"
                />
              </>
            )}
          </div>
        </div>
      }
    />
  );
}

export default React.memo(ExcelHeaderNotice);
