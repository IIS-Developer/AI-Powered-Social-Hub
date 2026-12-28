'use client';

import React from 'react';
import { Tooltip, Typography } from 'antd';

const { Text } = Typography;

/**
 * Compact single-line page toolbar. Page titles live in the TopBar navbar;
 * this component renders an optional subtle info hint on the left and
 * primary page actions on the right without duplicating the page heading.
 */
export default function PageHeader({ subtitle, children }) {
  if (!children && !subtitle) return null;
  return (
    <div
      className="sh-page-toolbar"
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 8,
        minHeight: 32,
        flexShrink: 0,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
        {subtitle && (
          <Tooltip title={subtitle}>
            <Text
              ellipsis
              style={{ fontSize: 12.5, color: 'var(--neu-muted)', maxWidth: 520, cursor: 'help' }}
            >
              {subtitle}
            </Text>
          </Tooltip>
        )}
      </div>
      {children && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flexShrink: 0 }}>
          {children}
        </div>
      )}
    </div>
  );
}
