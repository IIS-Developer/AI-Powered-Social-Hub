'use client';

import React from 'react';
import { Tag } from 'antd';

/**
 * Shared status badge. Pass an antd color (see lib/statusColors.js) or a
 * hex string; text defaults to UPPER_SNAKE rendering of the value.
 */
function StatusTag({ value, color = 'default', label, style, ...rest }) {
  const text =
    label ??
    (value === null || value === undefined || value === ''
      ? '—'
      : String(value).replace(/_/g, ' ').toUpperCase());
  return (
    <Tag color={color} style={{ margin: 0, ...style }} {...rest}>
      {text}
    </Tag>
  );
}

export default React.memo(StatusTag);
