'use client';

import { useEffect } from 'react';
import { App } from 'antd';
import { setNotificationApi } from '../lib/notify';

export default function NotificationBridge() {
  const { notification } = App.useApp();

  useEffect(() => {
    setNotificationApi(notification);
    return () => setNotificationApi(null);
  }, [notification]);

  return null;
}
