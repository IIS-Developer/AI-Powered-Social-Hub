'use client';

import React from 'react';
import { Card, Empty, Skeleton, Space, Typography } from 'antd';

const { Text } = Typography;

const PASTEL_TONES = ['blue', 'lavender', 'mint', 'peach', 'pink'];

function getChipClass(tone) {
  if (!tone || tone === 'blue') return 'chip chip--sm';
  return `chip chip--sm chip--${tone}`;
}

/**
 * Comfortable toolbar directly above an AppTable: search/filters on the left,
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
        gap: 10,
        marginBottom: 10,
        ...style,
      }}
    >
      {children || (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', flex: '1 1 auto', minWidth: 0 }}>
            {left}
          </div>
          {right && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', flexShrink: 0 }}>
              {right}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Consistent empty state with soft pastel icon chip and optional action node.
 */
export function EmptyState({ description = 'No records found', icon, action, tone = 'lavender', style }) {
  return (
    <div style={{ padding: '28px 16px', textAlign: 'center', ...style }}>
      <Empty
        image={
          icon ? (
            <span className={getChipClass(tone)} style={{ width: 52, height: 52, fontSize: 22 }} aria-hidden="true">
              {icon}
            </span>
          ) : (
            Empty.PRESENTED_IMAGE_SIMPLE
          )
        }
        description={<Text style={{ fontSize: 14.5, color: 'var(--neu-muted)' }}>{description}</Text>}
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
    <div className="neu-table-surface" style={{ minHeight, padding: 16 }}>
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
 * Raised neumorphic KPI metric tile with multi-hue pastel icon chip.
 */
export function StatTile({ label, value, suffix, hint, icon, trend, tone = 'blue', onClick, style }) {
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
      className={`sh-stat-tile${interactive ? ' sh-stat-tile--interactive' : ''}`}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        cursor: interactive ? 'pointer' : 'default',
        minWidth: 0,
        ...style,
      }}
    >
      <div style={{ minWidth: 0 }}>
        <Text style={{ fontSize: 13.5, color: 'var(--neu-muted)', display: 'block', lineHeight: 1.3 }}>
          {label}
        </Text>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginTop: 4 }}>
          <Text strong style={{ fontSize: 22, color: 'var(--neu-heading)', lineHeight: 1.15 }}>
            {value ?? '—'}
          </Text>
          {suffix && (
            <Text style={{ fontSize: 13.5, color: 'var(--neu-muted)' }}>{suffix}</Text>
          )}
        </div>
        {hint && (
          <Text style={{ fontSize: 13, color: 'var(--neu-muted)', display: 'block', marginTop: 3 }} ellipsis>
            {hint}
          </Text>
        )}
      </div>
      {(icon || trend) && (
        <Space size={8} style={{ flexShrink: 0 }}>
          {trend}
          {icon && (
            <span className={getChipClass(tone)} aria-hidden="true">
              {icon}
            </span>
          )}
        </Space>
      )}
    </div>
  );
}

/**
 * Responsive single-row KPI strip with automatic multi-hue pastel variety.
 */
export function KpiStrip({ items = [], children, columns, className = '', style }) {
  const count = columns || Math.max(items.length, 1);
  return (
    <div
      className={`sh-kpi-strip${className ? ` ${className}` : ''}`}
      style={{
        gridTemplateColumns: children
          ? 'repeat(auto-fit, minmax(190px, 1fr))'
          : `repeat(auto-fit, minmax(${count > 4 ? 175 : 200}px, 1fr))`,
        ...style,
      }}
    >
      {children ||
        items.map((item, idx) => (
          <StatTile
            key={item.key || item.label || idx}
            tone={item.tone || PASTEL_TONES[idx % PASTEL_TONES.length]}
            {...item}
          />
        ))}
    </div>
  );
}
