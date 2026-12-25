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
    if (safeRoute.includes('/client-errors')) return;

    const now = Date.now();
    if (recentFingerprints.size > 100) {
      for (const [k, ts] of recentFingerprints.entries()) {
        if (now - ts > DEDUPE_WINDOW_MS) recentFingerprints.delete(k);
      }
    }
    const key = `${name}|${safeRoute}|${String(message).slice(0, 120)}`;
    const prev = recentFingerprints.get(key);
    if (prev && now - prev < DEDUPE_WINDOW_MS) return;
    recentFingerprints.set(key, now);

    reportClientError({ name, message, route: safeRoute, requestId, componentStack });
  } catch {
    // silent failure
  }
}
