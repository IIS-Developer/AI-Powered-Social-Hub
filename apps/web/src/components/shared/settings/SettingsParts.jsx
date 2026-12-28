'use client';

import React from 'react';
import { Switch, Tabs, Typography } from 'antd';

const { Text } = Typography;

/**
 * Clean settings section separated by a heading and subtle divider inside a raised surface.
 */
export function SettingsSection({ title, description, extra, children, style }) {
  return (
    <section className="sh-settings-section" style={style}>
      {(title || extra) && (
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 14,
            marginBottom: 12,
          }}
        >
          <div style={{ minWidth: 0 }}>
            {title && (
              <Text strong style={{ fontSize: 16, color: 'var(--neu-heading)', display: 'block' }}>
                {title}
              </Text>
            )}
            {description && (
              <Text style={{ fontSize: 13.5, color: 'var(--neu-muted)' }}>{description}</Text>
            )}
          </div>
          {extra && <div style={{ flexShrink: 0 }}>{extra}</div>}
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>{children}</div>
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
        gap: 14,
        padding: '8px 0',
        ...style,
      }}
    >
      <div style={{ minWidth: 220, flex: '1 1 280px' }}>
        <Text strong style={{ fontSize: 14.5, color: 'var(--neu-heading)', display: 'block' }}>
          {label}
        </Text>
        {description && (
          <Text style={{ fontSize: 13.5, color: 'var(--neu-muted)' }}>{description}</Text>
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
