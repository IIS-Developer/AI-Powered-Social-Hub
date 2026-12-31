'use client';

import React from 'react';
import { Alert, Badge } from 'antd';
import StatusTag from '../StatusTag';

/**
 * Lightweight status indicator dot + readable text label.
 * Delegates to StatusTag with `dot` so every status label shares one design.
 */
export function StatusDot({ status = 'default', color, tone, label, style, ...rest }) {
  return <StatusTag status={status} color={color} tone={tone} label={label} dot style={style} {...rest} />;
}

/**
 * Inline alert wrapper passing through all Ant Design Alert props.
 */
export function InlineAlert({ showIcon = true, style, ...props }) {
  return <Alert showIcon={showIcon} style={{ borderRadius: 'var(--neu-radius-md)', ...style }} {...props} />;
}

/**
 * Notification indicator dot wrapper around Ant Design Badge.
 */
export function AppBadge(props) {
  return <Badge {...props} />;
}
