'use client';

import React, { useEffect, useState } from 'react';
import { SyncOutlined } from '@ant-design/icons';
import { Tag } from 'antd';
import { getSocketStatus, subscribeSocketStatus } from '../services/socketClient';

export default function SocketStatusChip() {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    let graceTimer = null;

    const applyStatus = ({ everConnected, paused: isPaused }) => {
      const shouldShow = Boolean(everConnected && isPaused);
      if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
      if (!shouldShow) {
        setPaused(false);
        return;
      }
      graceTimer = setTimeout(() => {
        setPaused(true);
      }, 2000);
    };

    applyStatus(getSocketStatus());
    const unsub = subscribeSocketStatus(applyStatus);
    return () => {
      if (graceTimer) clearTimeout(graceTimer);
      unsub();
    };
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
