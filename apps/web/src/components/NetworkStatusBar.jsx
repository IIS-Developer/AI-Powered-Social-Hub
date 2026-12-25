'use client';

import React, { useEffect, useRef, useState } from 'react';
import { LoadingOutlined, WifiOutlined } from '@ant-design/icons';
import { useStatus } from '../context/StatusContext';
import { subscribeSlowRequest } from '../services/apiClient';

export default function NetworkStatusBar() {
  const { isBrowserOnline: isOnline, serverUnreachable, staleActive, refreshHealth } = useStatus();
  const [serverWaking, setServerWaking] = useState(false);
  const probeTimerRef = useRef(null);
  const probeDelayRef = useRef(5000);

  useEffect(() => subscribeSlowRequest(setServerWaking), []);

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

  if (isOnline && !serverUnreachable && !staleActive && !serverWaking) {
    return null;
  }

  const isWakeNotice = isOnline && !serverUnreachable && !staleActive && serverWaking;
  const text = !isOnline
    ? "You're offline. We'll reconnect automatically."
    : serverUnreachable
      ? "Can't reach our servers. Retrying..."
      : isWakeNotice
        ? 'Waking up server, please wait a moment…'
        : 'Showing saved data';

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        top: 12,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 1200,
        maxWidth: 'calc(100vw - 32px)',
        padding: '8px 18px',
        borderRadius: 9999,
        background: !isOnline ? '#FEF3C7' : isWakeNotice ? '#EEF2FF' : '#FEE2E2',
        color: !isOnline ? '#92400E' : isWakeNotice ? '#3730A3' : '#991B1B',
        border: '1px solid rgba(0, 0, 0, 0.08)',
        boxShadow: 'var(--neu-shadow-floating)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        fontSize: 13.5,
        fontWeight: 600,
      }}
    >
      {isWakeNotice ? <LoadingOutlined spin /> : <WifiOutlined />}
      <span>{text}</span>
      {staleActive && (isOnline && serverUnreachable) && (
        <span style={{ fontWeight: 500, opacity: 0.85 }}>· Showing saved data</span>
      )}
    </div>
  );
}
