'use client';

import React from 'react';
import { Card, Empty, Skeleton, Space, Typography } from 'antd';

const { Text } = Typography;

/**
 * Compact toolbar directly above an AppTable: search/filters on the left,
 * export/bulk actions on the right.
 */
export function TableToolbar({ left, right, children, className = '', style }) {
  return (
    <div
      className={`sh-table-toolbar${className ? ` ${className}` : ''}`}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 8,
        marginBottom: 8,
        ...style,
      }}
    >
      {children || (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: '1 1 auto', minWidth: 0 }}>
            {left}
          </div>
          {right && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flexShrink: 0 }}>
              {right}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Consistent empty state with optional action node.
 */
export function EmptyState({ description = 'No records found', icon, action, style }) {
  return (
    <div style={{ padding: '24px 12px', textAlign: 'center', ...style }}>
      <Empty
        image={icon ?? Empty.PRESENTED_IMAGE_SIMPLE}
        description={<Text type="secondary" style={{ fontSize: 13 }}>{description}</Text>}
      >
        {action}
      </Empty>
    </div>
  );
}

/**
 * Height-reserving skeleton for tables to prevent layout shift during initial loads.
 */
export function TableSkeleton({ rows = 6, minHeight = 280 }) {
  return (
    <div className="neu-table-surface" style={{ minHeight, padding: 14 }}>
      <Skeleton active title={{ width: '35%' }} paragraph={{ rows, width: '100%' }} />
    </div>
  );
}

/**
 * Height-reserving skeleton for content cards.
 */
export function CardSkeleton({ rows = 3, minHeight = 140 }) {
  return (
    <Card className="neu-card" variant="borderless" style={{ minHeight }}>
      <Skeleton active paragraph={{ rows }} />
    </Card>
  );
}

/**
 * Compact KPI metric tile without heavy nested card chrome.
 */
export function StatTile({ label, value, suffix, hint, icon, trend, onClick, style }) {
  const interactive = typeof onClick === 'function';
  return (
    <div
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={onClick}
      onKeyDown={
        interactive
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick(e);
              }
            }
          : undefined
      }
      className="sh-stat-tile"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        padding: '10px 12px',
        borderRadius: 'var(--neu-radius-md)',
        background: 'var(--neu-surface)',
        border: '1px solid var(--neu-surface-card-border)',
        cursor: interactive ? 'pointer' : 'default',
        minWidth: 0,
        ...style,
      }}
    >
      <div style={{ minWidth: 0 }}>
        <Text style={{ fontSize: 12, color: 'var(--neu-muted)', display: 'block', lineHeight: 1.25 }}>
          {label}
        </Text>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, marginTop: 2 }}>
          <Text strong style={{ fontSize: 19, color: 'var(--neu-heading)', lineHeight: 1.15 }}>
            {value ?? '—'}
          </Text>
          {suffix && (
            <Text style={{ fontSize: 12, color: 'var(--neu-muted)' }}>{suffix}</Text>
          )}
        </div>
        {hint && (
          <Text style={{ fontSize: 11.5, color: 'var(--neu-muted)', display: 'block', marginTop: 2 }} ellipsis>
            {hint}
          </Text>
        )}
      </div>
      {(icon || trend) && (
        <Space size={6} style={{ flexShrink: 0 }}>
          {trend}
          {icon && (
            <span className="chip chip--sm" aria-hidden="true">
              {icon}
            </span>
          )}
        </Space>
      )}
    </div>
  );
}

/**
 * Responsive single-row KPI strip replacing grids of heavy StatCards.
 */
export function KpiStrip({ items = [], children, columns, className = '', style }) {
  const count = columns || Math.max(items.length, 1);
  return (
    <div
      className={`sh-kpi-strip${className ? ` ${className}` : ''}`}
      style={{
        display: 'grid',
        gridTemplateColumns: children
          ? `repeat(auto-fit, minmax(170px, 1fr))`
          : `repeat(auto-fit, minmax(${count > 4 ? 150 : 180}px, 1fr))`,
        gap: 10,
        flexShrink: 0,
        ...style,
      }}
    >
      {children || items.map((item, idx) => <StatTile key={item.key || item.label || idx} {...item} />)}
    </div>
  );
}
