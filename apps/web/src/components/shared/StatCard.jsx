'use client';

import React from 'react';
import { Card, Space, Statistic, Typography } from 'antd';

const { Text } = Typography;

/**
 * Shared KPI stat card matching the existing .neu-card + Statistic layout.
 */
function StatCard({
  title,
  value,
  suffix,
  subtitle,
  subtitleStyle,
  icon,
  chipClassName = 'chip',
  progressPercent,
  children,
}) {
  const body = (
    <>
      <Statistic title={title} value={value} suffix={suffix} />
      {subtitle !== undefined && subtitle !== null && (
        <Text style={{ fontSize: 12, ...subtitleStyle }}>{subtitle}</Text>
      )}
      {typeof progressPercent === 'number' && (
        <div className="progress" style={{ marginTop: 6 }}>
          <div className="progress__fill" style={{ width: `${progressPercent}%` }} />
        </div>
      )}
      {children}
    </>
  );

  return (
    <Card className="neu-card" variant="borderless">
      {icon ? (
        <Space align="start" style={typeof progressPercent === 'number' ? { width: '100%' } : undefined}>
          <span className={chipClassName} aria-hidden="true">
            {icon}
          </span>
          <div style={typeof progressPercent === 'number' ? { flex: 1 } : undefined}>{body}</div>
        </Space>
      ) : (
        body
      )}
    </Card>
  );
}

export default React.memo(StatCard);
