'use client';

import React, { useEffect, useState } from 'react';
import { Card, Col, Row, Skeleton, Space } from 'antd';

/**
 * Lightweight in-shell content skeleton with reserved heights.
 * Delays ~150ms before painting so instant cached transitions never flash.
 */
export default function SkeletonPage({ delayMs = 150 }) {
  const [visible, setVisible] = useState(delayMs <= 0);

  useEffect(() => {
    if (delayMs <= 0) return undefined;
    const timer = setTimeout(() => setVisible(true), delayMs);
    return () => clearTimeout(timer);
  }, [delayMs]);

  if (!visible) {
    return <div style={{ minHeight: 520 }} aria-hidden="true" />;
  }

  return (
    <Space direction="vertical" size={20} style={{ width: '100%', minHeight: 520 }}>
      <Card className="neu-card" variant="borderless">
        <Skeleton active title={{ width: '32%' }} paragraph={{ rows: 1, width: ['55%'] }} />
      </Card>
      <Row gutter={[20, 20]}>
        <Col xs={12} md={6}>
          <Card className="neu-card" variant="borderless">
            <Skeleton active title={{ width: '50%' }} paragraph={{ rows: 1, width: '70%' }} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card className="neu-card" variant="borderless">
            <Skeleton active title={{ width: '50%' }} paragraph={{ rows: 1, width: '70%' }} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card className="neu-card" variant="borderless">
            <Skeleton active title={{ width: '50%' }} paragraph={{ rows: 1, width: '70%' }} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card className="neu-card" variant="borderless">
            <Skeleton active title={{ width: '50%' }} paragraph={{ rows: 1, width: '70%' }} />
          </Card>
        </Col>
      </Row>
      <Card className="neu-card" variant="borderless">
        <Skeleton active title={{ width: '24%' }} paragraph={{ rows: 5 }} />
      </Card>
    </Space>
  );
}
