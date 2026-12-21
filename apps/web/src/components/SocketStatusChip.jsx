'use client';

import React, { useEffect, useState } from 'react';
import { SyncOutlined } from '@ant-design/icons';
import { Tag } from 'antd';
import { subscribeSocketStatus } from '../services/socketClient';

export default function SocketStatusChip() {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    return subscribeSocketStatus(({ everConnected, paused: isPaused }) => {
      setPaused(Boolean(everConnected && isPaused));
    });
  }, []);

  if (!paused) {
    return null;
  }

  return (
    <Tag
      role="status"
      aria-live="polite"
      color="warning"
      icon={<SyncOutlined spin />}
      style={{ margin: 0, fontSize: 12 }}
    >
      Live updates paused - reconnecting...
    </Tag>
  );
}
