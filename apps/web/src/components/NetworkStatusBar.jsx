'use client';

import React, { useEffect, useRef, useState } from 'react';
import { WifiOutlined } from '@ant-design/icons';
import {
  clearGetCache,
  getStaleWhileErrorActive,
  subscribeStaleState,
} from '../services/apiClient';

function getHealthUrl() {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000/api/v1';
  return `${configured.replace(/\/$/, '')}/health`;
}

export default function NetworkStatusBar() {
  const [isOnline, setIsOnline] = useState(true);
  const [serverUnreachable, setServerUnreachable] = useState(false);
  const [staleActive, setStaleActive] = useState(() => getStaleWhileErrorActive());
  const probeTimerRef = useRef(null);
  const probeDelayRef = useRef(5000);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) setIsOnline(window.navigator.onLine !== false);
    });

    const onOnline = () => {
      setIsOnline(true);
      probeDelayRef.current = 5000;
      clearGetCache();
      setServerUnreachable(false);
      window.dispatchEvent(new CustomEvent('sh:network-recovered'));
    };

    const onOffline = () => {
      setIsOnline(false);
    };

    const unsubStale = subscribeStaleState((active) => {
      setStaleActive(active);
      if (active && window.navigator.onLine !== false) {
        setServerUnreachable(true);
      }
    });

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      mounted = false;
      unsubStale();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!serverUnreachable || !isOnline) {
      if (probeTimerRef.current) {
        clearTimeout(probeTimerRef.current);
        probeTimerRef.current = null;
      }
      return undefined;
    }

    let cancelled = false;
    const scheduleProbe = () => {
      probeTimerRef.current = setTimeout(async () => {
        if (cancelled) return;
        try {
          const res = await fetch(getHealthUrl(), { cache: 'no-store' });
          if (res.ok) {
            setServerUnreachable(false);
            probeDelayRef.current = 5000;
            clearGetCache();
            window.dispatchEvent(new CustomEvent('sh:network-recovered'));
            return;
          }
        } catch {
          // still unreachable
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
  }, [serverUnreachable, isOnline]);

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
