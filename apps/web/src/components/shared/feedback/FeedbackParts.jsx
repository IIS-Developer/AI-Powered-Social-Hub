'use client';

import React from 'react';
import { Alert, Typography } from 'antd';

const { Text } = Typography;

const DOT_COLORS = {
  success: '#15803D',
  green: '#15803D',
  active: '#15803D',
  connected: '#15803D',
  warning: '#B45309',
  gold: '#B45309',
  processing: '#1D4ED8',
  blue: '#1D4ED8',
  purple: '#7B68EE',
  error: '#BE123C',
  red: '#BE123C',
  failed: '#BE123C',
  default: '#71717A',
};

/**
 * Lightweight status indicator dot + text label (replaces heavy coloured chips in dense rows).
 */
export function StatusDot({ status = 'default', color, label, style }) {
  const key = String(color || status || 'default').toLowerCase();
  const dotColor = DOT_COLORS[key] || (color && color.startsWith('#') ? color : DOT_COLORS.default);
  const text =
    label ??
    (status === null || status === undefined || status === ''
      ? '—'
      : String(status).replace(/_/g, ' '));

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, ...style }}>
      <span
        aria-hidden="true"
        style={{
          width: 7,
          height: 7,
          borderRadius: '50%',
          backgroundColor: dotColor,
          flexShrink: 0,
        }}
      />
      <Text style={{ fontSize: 13, color: 'var(--neu-text)', textTransform: 'capitalize' }}>{text}</Text>
    </span>
  );
}

/**
 * Compact inline alert wrapper passing through all Ant Design Alert props.
 */
export function InlineAlert({ showIcon = true, style, ...props }) {
  return <Alert showIcon={showIcon} style={{ borderRadius: 'var(--neu-radius-sm)', ...style }} {...props} />;
}
