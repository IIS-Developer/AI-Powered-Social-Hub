'use client';

import React from 'react';
import { Alert, Typography } from 'antd';
import { NEU_TOKENS } from '../../../lib/themeTokens';

const { Text } = Typography;

const DOT_COLORS = {
  success: NEU_TOKENS.success,
  green: NEU_TOKENS.success,
  active: NEU_TOKENS.success,
  connected: NEU_TOKENS.success,
  warning: NEU_TOKENS.warning,
  gold: NEU_TOKENS.warning,
  processing: NEU_TOKENS.info,
  blue: NEU_TOKENS.info,
  purple: NEU_TOKENS.accent,
  error: NEU_TOKENS.danger,
  red: NEU_TOKENS.danger,
  failed: NEU_TOKENS.danger,
  default: NEU_TOKENS.muted,
};

/**
 * Lightweight status indicator dot + readable text label.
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
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, ...style }}>
      <span
        aria-hidden="true"
        style={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          backgroundColor: dotColor,
          flexShrink: 0,
        }}
      />
      <Text style={{ fontSize: 13.5, color: 'var(--neu-text)', textTransform: 'capitalize' }}>{text}</Text>
    </span>
  );
}

/**
 * Inline alert wrapper passing through all Ant Design Alert props.
 */
export function InlineAlert({ showIcon = true, style, ...props }) {
  return <Alert showIcon={showIcon} style={{ borderRadius: 'var(--neu-radius-md)', ...style }} {...props} />;
}
