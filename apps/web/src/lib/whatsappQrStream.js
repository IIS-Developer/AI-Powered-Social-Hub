'use client';

import { getAccessToken, getApiBaseUrl, getStoredActiveClientId } from '../services/apiClient';

/**
 * Opens an SSE stream to `/whatsapp/:id/qr-stream` so Vercel Fluid Compute
 * keeps the Baileys QR-pairing instance active and unfrozen until connected.
 * Returns an abort/cleanup function.
 */
export function subscribeWhatsappQrStream(accountId, { clientId, onUpdate } = {}) {
  if (typeof window === 'undefined' || !accountId) return () => {};
  const controller = new AbortController();
  const baseUrl = getApiBaseUrl();
  const token = getAccessToken();
  const resolvedClientId = clientId === false ? null : (clientId || getStoredActiveClientId());

  const headers = {
    Accept: 'text/event-stream',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(resolvedClientId ? { 'x-client-id': String(resolvedClientId) } : {}),
  };

  (async () => {
    try {
      const res = await fetch(`${baseUrl}/whatsapp/${Number(accountId)}/qr-stream`, {
        method: 'GET',
        credentials: 'include',
        headers,
        signal: controller.signal,
      });
      if (!res.ok || !res.body) return;

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done || controller.signal.aborted) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split(/\r?\n\r?\n/);
        buffer = chunks.pop() || '';
        for (const chunk of chunks) {
          const dataLine = chunk
            .split(/\r?\n/)
            .find((l) => l.startsWith('data:'));
          if (!dataLine) continue;
          try {
            const payload = JSON.parse(dataLine.slice(5).trim());
            if (controller.signal.aborted) return;
            onUpdate?.(payload);
            if (payload?.status === 'connected' || payload?.status === 'qr_expired') {
              controller.abort();
              return;
            }
          } catch {
            // ignore malformed SSE JSON frame
          }
        }
      }
    } catch {
      // aborted or transient network drop; polling fallback covers it
    }
  })();

  return () => controller.abort();
}
