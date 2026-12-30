'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Empty, Input, Popover, Table, Tooltip, Typography } from 'antd';
import { MoreOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';

const DEFAULT_PAGINATION = {
  defaultPageSize: 25,
  showSizeChanger: { showSearch: false },
  pageSizeOptions: ['10', '25', '50', '100'],
};

const ACTION_TITLES = new Set(['action', 'actions']);
const SORT_DIRECTIONS = ['ascend', 'descend', null];

function isActionColumn(col) {
  const key = String(col.key ?? '').toLowerCase();
  const title = typeof col.title === 'string' ? col.title.toLowerCase() : '';
  return key === 'actions' || ACTION_TITLES.has(title) || (!col.dataIndex && !col.sorter);
}

function columnKey(col, index) {
  if (col.key != null) return String(col.key);
  if (Array.isArray(col.dataIndex)) return col.dataIndex.join('.');
  if (typeof col.dataIndex === 'string') return col.dataIndex;
  return `__col_${index}`;
}

function columnLabel(col, index) {
  if (typeof col.title === 'string' && col.title.trim()) return col.title;
  if (col.key != null) return String(col.key);
  if (typeof col.dataIndex === 'string') return col.dataIndex;
  if (Array.isArray(col.dataIndex)) return col.dataIndex.join(' . ');
  return `Column ${index + 1}`;
}

function readPath(record, dataIndex) {
  if (Array.isArray(dataIndex)) {
    return dataIndex.reduce((acc, k) => (acc == null ? acc : acc[k]), record);
  }
  return record?.[dataIndex];
}

function isEmptyValue(v) {
  return v === null || v === undefined || v === '';
}

function looksNumeric(v) {
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v === 'string' && v.trim() !== '') return !Number.isNaN(Number(v));
  return false;
}

function looksDate(v) {
  if (typeof v !== 'string' || !v.trim()) return false;
  if (/^\d{4}-\d{2}-\d{2}/.test(v) || /\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/.test(v) || /T\d{2}:\d{2}/.test(v)) {
    return !Number.isNaN(Date.parse(v));
  }
  return false;
}

function compareValues(a, b) {
  const aEmpty = isEmptyValue(a);
  const bEmpty = isEmptyValue(b);
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  if (looksNumeric(a) && looksNumeric(b)) {
    return Number(a) - Number(b);
  }
  if (looksDate(a) && looksDate(b)) {
    return Date.parse(a) - Date.parse(b);
  }
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function withAutoSorter(col, index, serverSide = false) {
  if (col.sorter === false || isActionColumn(col)) return col;
  if (serverSide) {
    // Server owns ordering: keep a truthy sorter so antd renders sort UI and
    // fires onChange; the comparator itself is never used client-side.
    if (!col.dataIndex && !col.key) return col;
    return { ...col, sorter: col.sorter || (() => 0), sortDirections: col.sortDirections || SORT_DIRECTIONS };
  }
  if (col.sorter) {
    return col.sortDirections ? col : { ...col, sortDirections: SORT_DIRECTIONS };
  }
  if (!col.dataIndex) return col;
  return {
    ...col,
    sorter: (a, b) => compareValues(readPath(a, col.dataIndex), readPath(b, col.dataIndex)),
    sortDirections: SORT_DIRECTIONS,
  };
}

function loadHidden(tableId) {
  if (!tableId || typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(`app_table_cols_${tableId}`);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function ColumnManager({ columns, hidden, onToggle, onReset, showSearch }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const visibleDataCount = columns.filter((c) => !c.__isAction && !hidden.has(c.__key)).length;

  const items = columns
    .filter((c) => !c.__isAction)
    .filter((c) => !q || c.__label.toLowerCase().includes(q));

  return (
    <div className="app-table-colmenu">
      <div className="app-table-colmenu-head">
        <Typography.Text strong style={{ fontSize: 12.5 }}>Manage Columns</Typography.Text>
        <Button
          type="link"
          size="small"
          icon={<ReloadOutlined />}
          onClick={onReset}
          style={{ padding: 0, fontSize: 12, height: 'auto' }}
        >
          Reset
        </Button>
      </div>
      {showSearch && (
        <Input
          size="small"
          allowClear
          prefix={<SearchOutlined style={{ color: 'var(--neu-muted)' }} />}
          placeholder="Filter columns..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ marginBottom: 8 }}
        />
      )}
      <div className="app-table-colmenu-list">
        {items.length === 0 && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>No columns match.</Typography.Text>
        )}
        {items.map((c) => {
          const isLastVisible = !hidden.has(c.__key) && visibleDataCount <= 1;
          return (
            <Checkbox
              key={c.__key}
              checked={!hidden.has(c.__key)}
              disabled={isLastVisible}
              onChange={(e) => onToggle(c.__key, e.target.checked)}
              className="app-table-colmenu-item"
            >
              <span className="app-table-colmenu-label">{c.__label}</span>
            </Checkbox>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Single source of truth for every data table in the app.
 * Renders the shared `.neu-table-surface` wrapper, unified antd Table defaults,
 * auto ASC/DESC sorting on data columns, and a "Manage Columns" popover.
 * Every antd Table prop is forwarded unchanged.
 */
export default function AppTable({
  columns = [],
  pagination,
  scroll,
  locale,
  size = 'small',
  rowKey,
  noSurface = false,
  surfaceClassName = '',
  tableId,
  hideColumnManager = false,
  autoHeight,
  maxBodyHeight = 400,
  'aria-label': ariaLabel,
  // Server-side mode: parent owns pagination/sort/filter state.
  // Pass serverPagination={{current,pageSize,total}} and onTableChange(info)
  // where info = {page,pageSize,sortBy,sortOrder}. When set, client-side
  // auto-sorters are skipped (the server owns ordering).
  serverPagination,
  onTableChange,
  ...props
}) {
  const [hiddenKeys, setHiddenKeys] = useState(() => new Set());
  const surfaceRef = useRef(null);
  const [measuredY, setMeasuredY] = useState(undefined);
  const [isTableFill, setIsTableFill] = useState(false);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) setHiddenKeys(loadHidden(tableId));
    });
    return () => {
      active = false;
    };
  }, [tableId]);

  useEffect(() => {
    if (scroll === false || (scroll && scroll.y !== undefined) || autoHeight === false) {
      return undefined;
    }
    const el = surfaceRef.current;
    if (!el || typeof window === 'undefined') return undefined;
    const insideTableContainer = autoHeight === true || Boolean(el.closest('.sh-page-container--table'));
    setIsTableFill(insideTableContainer);

    if (!insideTableContainer) {
      setMeasuredY(maxBodyHeight);
      return undefined;
    }

    const computeHeight = () => {
      if (window.innerWidth < 768) {
        setMeasuredY(Math.min(420, Math.max(240, Math.round(window.innerHeight * 0.48))));
        return;
      }
      const rect = el.getBoundingClientRect();
      const toolbarH = el.querySelector('.app-table-toolbar')?.getBoundingClientRect().height || 0;
      const theadH = el.querySelector('.ant-table-thead')?.getBoundingClientRect().height || 42;
      const pagEl = el.querySelector('.ant-table-pagination');
      const pagH = pagEl ? pagEl.getBoundingClientRect().height + 16 : 12;
      const viewportAvail = Math.max(220, Math.floor(window.innerHeight - rect.top - toolbarH - theadH - pagH - 28));
      if (rect.height > 140) {
        const boxAvail = Math.max(220, Math.floor(rect.height - toolbarH - theadH - pagH - 18));
        setMeasuredY(Math.min(boxAvail, viewportAvail));
      } else {
        setMeasuredY(viewportAvail);
      }
    };

    computeHeight();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(computeHeight);
    ro.observe(el);
    window.addEventListener('resize', computeHeight);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', computeHeight);
    };
  }, [autoHeight, maxBodyHeight, scroll]);

  const serverSide = serverPagination != null || typeof onTableChange === 'function';

  const { processedColumns, hideableColumns } = useMemo(() => {
    const keyed = columns.map((col, index) => ({
      ...withAutoSorter(col, index, serverSide),
      __key: columnKey(col, index),
      __label: columnLabel(col, index),
      __isAction: isActionColumn(col),
    }));
    return {
      processedColumns: keyed,
      hideableColumns: keyed.filter((c) => !c.__isAction && !String(c.__key).startsWith('__col_')),
    };
  }, [columns, serverSide]);

  const visibleColumns = useMemo(
    () => processedColumns.filter((c) => c.__isAction || !hiddenKeys.has(c.__key)),
    [processedColumns, hiddenKeys]
  );

  const persist = useCallback(
    (next) => {
      setHiddenKeys(next);
      if (tableId && typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(`app_table_cols_${tableId}`, JSON.stringify([...next]));
        } catch { /* ignore */ }
      }
    },
    [tableId]
  );

  const handleToggle = useCallback(
    (key, checked) => {
      const next = new Set(hiddenKeys);
      if (checked) next.delete(key);
      else next.add(key);
      persist(next);
    },
    [hiddenKeys, persist]
  );

  const handleReset = useCallback(() => persist(new Set()), [persist]);

  const mergedPagination =
    pagination === false
      ? false
      : serverPagination
        ? {
            current: serverPagination.current ?? 1,
            pageSize: serverPagination.pageSize ?? 25,
            total: serverPagination.total ?? 0,
            showSizeChanger: { showSearch: false },
            showTotal: (t) => `${t} total`,
            pageSizeOptions: ['10', '25', '50', '100'],
          }
        : { ...DEFAULT_PAGINATION, ...(pagination || {}) };
  const isEmptyData = Array.isArray(props.dataSource) && props.dataSource.length === 0;
  const effectiveY = autoHeight === false ? maxBodyHeight : measuredY;
  const effectiveTableFill = autoHeight === false ? false : isTableFill;

  const mergedScroll =
    scroll === false || isEmptyData
      ? undefined
      : {
          x: 'max-content',
          ...(effectiveY !== undefined ? { y: effectiveY } : {}),
          ...(scroll || {}),
        };

  const handleServerChange = (paginationInfo, filters, sorter) => {
    if (!onTableChange) return;
    const first = Array.isArray(sorter) ? sorter[0] : sorter;
    onTableChange({
      page: paginationInfo?.current ?? 1,
      pageSize: paginationInfo?.pageSize ?? 10,
      sortBy: first?.field != null ? String(first.field) : null,
      sortOrder: first?.order === 'ascend' ? 'ASC' : first?.order === 'descend' ? 'DESC' : null,
      filters,
    });
  };

  const showManager = !hideColumnManager && hideableColumns.length > 0;
  const hiddenCount = hiddenKeys.size;

  const columnManagerBtn = useMemo(
    () =>
      showManager ? (
        <Tooltip title={hiddenCount > 0 ? `Manage columns (${hiddenCount} hidden)` : 'Manage columns'}>
          <Popover
            trigger="click"
            placement="bottomRight"
            content={
              <ColumnManager
                columns={hideableColumns}
                hidden={hiddenKeys}
                onToggle={handleToggle}
                onReset={handleReset}
                showSearch={hideableColumns.length > 8}
              />
            }
          >
            <Button
              type="text"
              size="small"
              icon={<MoreOutlined style={{ fontSize: 16, color: 'var(--neu-heading, #27272A)' }} />}
              aria-label="Manage columns"
              className="app-table-toolbar-btn"
              onClick={(e) => e.stopPropagation()}
              style={{
                width: 24,
                height: 24,
                padding: 0,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 6,
              }}
            />
          </Popover>
        </Tooltip>
      ) : null,
    [showManager, hiddenCount, hideableColumns, hiddenKeys, handleToggle, handleReset]
  );

  const finalColumns = visibleColumns;

  const table = (
    <Table
      size={size}
      showSorterTooltip={{
        target: 'full-header',
        placement: 'top',
      }}
      rowKey={rowKey}
      pagination={mergedPagination}
      scroll={mergedScroll}
      locale={{
        emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No records found" />,
        ...locale,
      }}
      columns={finalColumns}
      {...props}
      onChange={serverSide ? handleServerChange : props.onChange}
    />
  );

  if (noSurface) return table;
  return (
    <div
      ref={surfaceRef}
      role="region"
      aria-label={ariaLabel || 'Data table'}
      className={`neu-table-surface${effectiveTableFill ? ' sh-table-autoheight' : ''}${surfaceClassName ? ` ${surfaceClassName}` : ''}`}
      style={effectiveTableFill ? { flex: '0 1 auto', minHeight: 0, maxHeight: '100%', display: 'flex', flexDirection: 'column' } : undefined}
    >
      {columnManagerBtn && (
        <div
          className="app-table-toolbar"
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            padding: '2px 4px 6px',
          }}
        >
          {columnManagerBtn}
        </div>
      )}
      {table}
    </div>
  );
}