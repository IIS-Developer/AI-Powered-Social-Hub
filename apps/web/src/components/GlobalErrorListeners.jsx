'use client';

import { useEffect } from 'react';
import { notifyInfo } from '../lib/notify';
import { reportDedupedClientError } from '../lib/errorReporter';

const CHUNK_RELOAD_KEY = 'sh_chunk_reload_at';
const CHUNK_WINDOW_MS = 10_000;

function isChunkLoadError(err) {
  const name = String(err?.name || '');
  const msg = String(err?.message || '');
  if (name === 'ChunkLoadError') return true;
  return (
    /Loading chunk \d+ failed/i.test(msg) ||
    /Failed to fetch dynamically imported module/i.test(msg) ||
    /Importing a module script failed/i.test(msg)
  );
}

function handleChunkRecovery() {
  try {
    const prev = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
    const now = Date.now();
    if (!prev || now - prev > CHUNK_WINDOW_MS) {
      window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
      window.location.reload();
      return;
    }
    notifyInfo('A new version is available.', 'Refresh the page to load the latest update.', {
      duration: 0,
      action: {
        label: 'Refresh',
        onClick: () => window.location.reload(),
      },
    });
  } catch {
    // ignore storage errors
  }
}

export default function GlobalErrorListeners() {
  useEffect(() => {
    const clearTimer = setTimeout(() => {
      try {
        window.sessionStorage.removeItem(CHUNK_RELOAD_KEY);
      } catch {
        // ignore
      }
    }, CHUNK_WINDOW_MS);

    const onWindowError = (event) => {
      const err = event?.error || { name: 'Error', message: event?.message || 'Unhandled error' };
      const route = window.location.pathname || '/';
      const safeMsg = String(err?.message || event?.message || 'Unhandled window error').slice(0, 500);
      console.error('[GlobalWindowError]', { route, time: new Date().toISOString(), message: safeMsg });
      reportDedupedClientError({ name: err?.name || 'WindowError', message: safeMsg, route });
      if (isChunkLoadError(err)) {
        handleChunkRecovery();
      }
    };

    const onUnhandledRejection = (event) => {
      const reason = event?.reason;
      const route = window.location.pathname || '/';
      const safeMsg = String(reason?.message || reason || 'Unhandled promise rejection').slice(0, 500);
      console.error('[UnhandledRejection]', { route, time: new Date().toISOString(), message: safeMsg });
      reportDedupedClientError({
        name: reason?.name || 'UnhandledRejection',
        message: safeMsg,
        route,
        requestId: reason?.requestId || null,
        status: reason?.status ?? null,
      });
      if (isChunkLoadError(reason)) {
        handleChunkRecovery();
      }
    };

    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onUnhandledRejection);

    return () => {
      clearTimeout(clearTimer);
      window.removeEventListener('error', onWindowError);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
    };
  }, []);

  return null;
}
