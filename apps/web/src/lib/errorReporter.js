'use client';

import { reportClientError } from '../services/apiClient';

const DEDUPE_WINDOW_MS = 15_000;
const recentFingerprints = new Map();

/**
 * Deduplicated, silent client error reporter.
 * Never logs /client-errors itself or expected 401 refresh failures.
 */
export function reportDedupedClientError({
  name = 'Error',
  message,
  route,
  requestId = null,
  componentStack = null,
  status = null,
} = {}) {
  try {
    if (typeof window === 'undefined' || !message) return;
    if (status === 401) return;
    const safeRoute = String(route || window.location.pathname || '/').split('?')[0];
    if (safeRoute.includes('/client-errors') || safeRoute.includes('/auth/verify-send-credentials')) return;
    const cleanMsg = String(message)
      .replace(/\b(password|verificationToken|x-send-verify-token|token|secret)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
      .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[REDACTED_TOKEN]');

    const now = Date.now();
    if (recentFingerprints.size > 100) {
      for (const [k, ts] of recentFingerprints.entries()) {
        if (now - ts > DEDUPE_WINDOW_MS) recentFingerprints.delete(k);
      }
    }
    const key = `${name}|${safeRoute}|${cleanMsg.slice(0, 120)}`;
    const prev = recentFingerprints.get(key);
    if (prev && now - prev < DEDUPE_WINDOW_MS) return;
    recentFingerprints.set(key, now);

    reportClientError({ name, message: cleanMsg, route: safeRoute, requestId, componentStack });
  } catch {
    // silent failure
  }
}
