'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  apiRequest,
  clearGetCache,
  getStaleWhileErrorActive,
  subscribeStaleState,
} from '../services/apiClient';

const StatusContext = createContext({
  dbStatus: 'unknown',
  health: null,
  isBrowserOnline: true,
  serverUnreachable: false,
  staleActive: false,
  refreshHealth: async () => null,
});

const HEALTH_CACHE_KEY = 'sh_health_cache_v1';
const CACHE_TTL_MS = 60_000;
const POLL_INTERVAL_MS = 30_000;

let memoryCache = null;
let inflightHealthPromise = null;

function readCachedHealth() {
  if (memoryCache && Date.now() - memoryCache.ts < CACHE_TTL_MS) {
    return memoryCache;
  }
  if (typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage.getItem(HEALTH_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.ts === 'number' && Date.now() - parsed.ts < CACHE_TTL_MS) {
          memoryCache = parsed;
          return parsed;
        }
      }
    } catch {
      // ignore storage errors
    }
  }
  return null;
}

function writeCachedHealth(entry) {
  memoryCache = entry;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(HEALTH_CACHE_KEY, JSON.stringify(entry));
    } catch {
      // ignore storage errors
    }
  }
}

export function StatusProvider({ children }) {
  const [dbStatus, setDbStatus] = useState('unknown');
  const [health, setHealth] = useState(null);
  const [isBrowserOnline, setIsBrowserOnline] = useState(true);
  const [serverUnreachable, setServerUnreachable] = useState(false);
  const [staleActive, setStaleActive] = useState(() => getStaleWhileErrorActive());
  const consecutiveFailuresRef = useRef(0);

  const refreshHealth = useCallback(async ({ silent = true } = {}) => {
    if (typeof window !== 'undefined' && window.navigator.onLine === false) {
      return null;
    }
    if (inflightHealthPromise) {
      return inflightHealthPromise;
    }

    inflightHealthPromise = (async () => {
      try {
        const res = await apiRequest('/health', { fresh: !silent });
        const data = res?.data || null;
        const pgOk = data?.postgres?.connected === true || data?.postgres?.status === 'connected';
        consecutiveFailuresRef.current = 0;
        const nextStatus = pgOk ? 'online' : 'offline';
        setHealth(data);
        setDbStatus(nextStatus);
        setServerUnreachable(false);
        writeCachedHealth({ ts: Date.now(), dbStatus: nextStatus, health: data });
        return data;
      } catch {
        consecutiveFailuresRef.current += 1;
        if (consecutiveFailuresRef.current >= 2) {
          setDbStatus('offline');
          setServerUnreachable(true);
        }
        return null;
      } finally {
        inflightHealthPromise = null;
      }
    })();

    return inflightHealthPromise;
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    let active = true;

    const cached = readCachedHealth();
    queueMicrotask(() => {
      if (!active) return;
      setIsBrowserOnline(window.navigator.onLine !== false);
      if (cached) {
        setDbStatus(cached.dbStatus || 'unknown');
        setHealth(cached.health || null);
      }
      refreshHealth({ silent: true });
    });

    const onOnline = () => {
      setIsBrowserOnline(true);
      consecutiveFailuresRef.current = 0;
      clearGetCache();
      setServerUnreachable(false);
      window.dispatchEvent(new CustomEvent('sh:network-recovered'));
      refreshHealth({ silent: false });
    };

    const onOffline = () => {
      setIsBrowserOnline(false);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshHealth({ silent: true });
      }
    };

    const unsubStale = subscribeStaleState((isStale) => {
      setStaleActive(isStale);
      if (isStale && window.navigator.onLine !== false) {
        setServerUnreachable(true);
      }
    });

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibilityChange);

    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshHealth({ silent: true });
      }
    }, POLL_INTERVAL_MS);

    return () => {
      active = false;
      clearInterval(timer);
      unsubStale();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [refreshHealth]);

  const value = useMemo(
    () => ({
      dbStatus,
      health,
      isBrowserOnline,
      serverUnreachable,
      staleActive,
      refreshHealth,
    }),
    [dbStatus, health, isBrowserOnline, serverUnreachable, staleActive, refreshHealth]
  );

  return <StatusContext.Provider value={value}>{children}</StatusContext.Provider>;
}

export function useStatus() {
  return useContext(StatusContext);
}
