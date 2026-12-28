'use client';

import React from 'react';
import { Switch, Tabs, Typography } from 'antd';

const { Text } = Typography;

/**
 * Clean settings section separated by a heading and hairline divider instead of stacked cards.
 */
export function SettingsSection({ title, description, extra, children, style }) {
  return (
    <section
      className="sh-settings-section"
      style={{
        padding: '14px 0',
        borderBottom: '1px solid rgba(0, 0, 0, 0.07)',
        ...style,
      }}
    >
      {(title || extra) && (
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 12,
            marginBottom: 10,
          }}
        >
          <div style={{ minWidth: 0 }}>
            {title && (
              <Text strong style={{ fontSize: 15, color: 'var(--neu-heading)', display: 'block' }}>
                {title}
              </Text>
            )}
            {description && (
              <Text style={{ fontSize: 12.5, color: 'var(--neu-muted)' }}>{description}</Text>
            )}
          </div>
          {extra && <div style={{ flexShrink: 0 }}>{extra}</div>}
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{children}</div>
    </section>
  );
}

/**
 * Key-value setting row with label/description on the left and control on the right.
 */
export function SettingRow({ label, description, control, children, style }) {
  return (
    <div
      className="sh-setting-row"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 12,
        padding: '6px 0',
        ...style,
      }}
    >
      <div style={{ minWidth: 200, flex: '1 1 260px' }}>
        <Text strong style={{ fontSize: 13.5, color: 'var(--neu-heading)', display: 'block' }}>
          {label}
        </Text>
        {description && (
          <Text style={{ fontSize: 12, color: 'var(--neu-muted)' }}>{description}</Text>
        )}
      </div>
      <div style={{ flexShrink: 0 }}>{control ?? children}</div>
    </div>
  );
}

/**
 * SettingRow specialized for a boolean Ant Design Switch.
 */
export function ToggleRow({ label, description, checked, onChange, disabled, loading, style }) {
  return (
    <SettingRow
      label={label}
      description={description}
      style={style}
      control={<Switch checked={checked} onChange={onChange} disabled={disabled} loading={loading} />}
    />
  );
}

/**
 * Tabs wrapper passing through all Ant Design v5 Tabs props.
 */
export function SettingsTabs(props) {
  return <Tabs {...props} />;
}
