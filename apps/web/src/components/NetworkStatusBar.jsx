'use client';

import React, { useEffect, useRef } from 'react';
import { WifiOutlined } from '@ant-design/icons';
import { useStatus } from '../context/StatusContext';

export default function NetworkStatusBar() {
  const { isBrowserOnline: isOnline, serverUnreachable, staleActive, refreshHealth } = useStatus();
  const probeTimerRef = useRef(null);
  const probeDelayRef = useRef(5000);

  useEffect(() => {
    if (!serverUnreachable || !isOnline) {
      if (probeTimerRef.current) {
        clearTimeout(probeTimerRef.current);
        probeTimerRef.current = null;
      }
      probeDelayRef.current = 5000;
      return undefined;
    }

    let cancelled = false;
    const scheduleProbe = () => {
      probeTimerRef.current = setTimeout(async () => {
        if (cancelled) return;
        const ok = await refreshHealth({ silent: false });
        if (ok) {
          probeDelayRef.current = 5000;
          window.dispatchEvent(new CustomEvent('sh:network-recovered'));
          return;
        }
        probeDelayRef.current = Math.min(30_000, Math.round(probeDelayRef.current * 1.5));
        scheduleProbe();
      }, probeDelayRef.current);
    };

    scheduleProbe();
    return () => {
      cancelled = true;
      if (probeTimerRef.current) {
        clearTimeout(probeTimerRef.current);
        probeTimerRef.current = null;
      }
    };
  }, [serverUnreachable, isOnline, refreshHealth]);

  if (isOnline && !serverUnreachable && !staleActive) {
    return null;
  }

  const text = !isOnline
    ? "You're offline. We'll reconnect automatically."
    : serverUnreachable
      ? "Can't reach our servers. Retrying..."
      : 'Showing saved data';

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        width: '100%',
        padding: '8px 16px',
        background: !isOnline ? '#FEF3C7' : '#FEE2E2',
        color: !isOnline ? '#92400E' : '#991B1B',
        borderBottom: '1px solid rgba(0, 0, 0, 0.08)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        fontSize: 13.5,
        fontWeight: 600,
      }}
    >
      <WifiOutlined />
      <span>{text}</span>
      {staleActive && (isOnline && serverUnreachable) && (
        <span style={{ fontWeight: 500, opacity: 0.85 }}>· Showing saved data</span>
      )}
    </div>
  );
}
