import { getCurrentShopSlug } from '../lib/domain.js';

export function getApiBaseUrl() {
  const envUrl = String(process.env.NEXT_PUBLIC_API_BASE_URL || '').trim().replace(/\/+$/, '');
  if (typeof window !== 'undefined') {
    const h = window.location.hostname;
    const isLocalHost = h === 'localhost' || h === '127.0.0.1' || h.endsWith('.localhost');
    // In production (e.g. Vercel), always route browser API calls through same-origin /api/v1
    // (proxied via next.config.mjs rewrites) so auth cookies remain first-party and are never
    // blocked as third-party cookies on hard refresh.
    if (!isLocalHost) {
      return '/api/v1';
    }
    if (envUrl) {
      try {
        const u = new URL(envUrl);
        if (
          (h === '127.0.0.1' && u.hostname === 'localhost') ||
          (h === 'localhost' && u.hostname === '127.0.0.1')
        ) {
          u.hostname = h;
          return u.toString().replace(/\/$/, '');
        }
      } catch {
        // fallback to envUrl
      }
      return envUrl;
    }
    return 'http://localhost:4000/api/v1';
  }
  return envUrl || 'http://localhost:4000/api/v1';
}

function getSwaggerUrl() {
  if (typeof window !== 'undefined') {
    const h = window.location.hostname;
    const isLocalHost = h === 'localhost' || h === '127.0.0.1' || h.endsWith('.localhost');
    if (!isLocalHost) {
      return '/api-docs';
    }
  }
  return process.env.NEXT_PUBLIC_SWAGGER_URL || 'http://localhost:4000/api-docs';
}

export const SWAGGER_URL = getSwaggerUrl();

/**
 * Browser sessions persist via HTTP-only cookies managed by Express;
 * in-memory tokens remain as optional Bearer fallback.
 */
let sessionTokens = {
  accessToken: null,
  refreshToken: null,
};

let activeClientHeaderId = null;
let activeUserScope = 'anon';
let authPortalOverride = null;

const STALE_TTL_MS = 10 * 60 * 1000;
const getCache = new Map();
const inflightGets = new Map();
const lastGoodStore = new Map();
let staleActive = false;
const staleListeners = new Set();
let activeSlowCount = 0;
const slowListeners = new Set();

function notifySlowListeners() {
  const isSlow = activeSlowCount > 0;
  for (const cb of slowListeners) {
    try {
      cb(isSlow);
    } catch {
      // ignore
    }
  }
}

export function subscribeSlowRequest(cb) {
  if (typeof cb !== 'function') return () => {};
  slowListeners.add(cb);
  return () => slowListeners.delete(cb);
}

function notifyStaleListeners() {
  for (const cb of staleListeners) {
    try {
      cb(staleActive);
    } catch {
      // ignore listener errors
    }
  }
}

export function getStaleWhileErrorActive() {
  return staleActive;
}

export function subscribeStaleState(cb) {
  if (typeof cb !== 'function') return () => {};
  staleListeners.add(cb);
  return () => staleListeners.delete(cb);
}

export function setAuthPortal(portal) {
  authPortalOverride = portal === 'admin' || portal === 'client' ? portal : null;
  if (typeof window !== 'undefined') {
    try {
      if (authPortalOverride) {
        window.sessionStorage.setItem('sh_auth_portal', authPortalOverride);
      } else {
        window.sessionStorage.removeItem('sh_auth_portal');
      }
    } catch {
      // ignore storage error
    }
  }
}

export function setActiveUserScope(userId) {
  const nextScope = userId ? String(userId) : 'anon';
  if (nextScope !== activeUserScope) {
    lastGoodStore.clear();
    staleActive = false;
    notifyStaleListeners();
  }
  activeUserScope = nextScope;
}

export function getAuthPortal() {
  if (authPortalOverride) return authPortalOverride;
  if (typeof window === 'undefined') return null;
  const pathname = window.location.pathname || '';
  if (pathname === '/admin/login' || pathname.startsWith('/super-admin') || pathname.startsWith('/database-design')) {
    return 'admin';
  }
  if (pathname === '/login' || pathname.startsWith('/shop/')) {
    return 'client';
  }
  try {
    const stored = window.sessionStorage.getItem('sh_auth_portal');
    if (stored === 'admin' || stored === 'client') {
      authPortalOverride = stored;
      return stored;
    }
  } catch {
    // ignore storage error
  }
  return null;
}

export function invalidateApiCache() {
  getCache.clear();
  inflightGets.clear();
}

export function clearGetCache(pathPrefix = null) {
  if (!pathPrefix) {
    getCache.clear();
    inflightGets.clear();
    return;
  }
  for (const key of getCache.keys()) {
    const slashIdx = key.indexOf('/');
    const urlPart = slashIdx >= 0 ? key.slice(slashIdx) : key;
    if (urlPart.startsWith(pathPrefix)) {
      getCache.delete(key);
    }
  }
}

export function resolveCacheTtlMs(path, cacheTtlMs = null) {
  if (typeof cacheTtlMs === 'number') return cacheTtlMs;
  if (!path || path.startsWith('/auth/') || path.includes('/qr') || path.includes('/pdf/jobs/') || path.includes('/progress')) {
    return 0;
  }
  if (
    path.startsWith('/config/') ||
    path.startsWith('/pdf/templates') ||
    path.startsWith('/roles') ||
    path.startsWith('/message-templates') ||
    path.startsWith('/admin/clients')
  ) {
    return 5 * 60_000;
  }
  return 60_000;
}

export function buildCacheKey(path, { auth = true, clientId = null } = {}) {
  const clientScope = auth
    ? String(clientId === false ? 'platform' : (clientId || activeClientHeaderId || getStoredActiveClientId() || 'none'))
    : 'public';
  return `${clientScope}:${activeUserScope}:${path}`;
}

export function getCachedResponse(path, { auth = true, clientId = null, allowStale = true, cacheTtlMs = null } = {}) {
  if (!path) return null;
  const ttl = resolveCacheTtlMs(path, cacheTtlMs);
  if (ttl <= 0) return null;
  const key = buildCacheKey(path, { auth, clientId });
  const entry = getCache.get(key);
  if (!entry) return null;
  const age = Date.now() - entry.ts;
  const isStale = age >= ttl;
  if (isStale && !allowStale) return null;
  return { data: entry.data, ts: entry.ts, isStale };
}

export function prefetchGet(path, opts = {}) {
  if (!path || typeof path !== 'string') return Promise.resolve(null);
  const existing = getCachedResponse(path, { ...opts, allowStale: false });
  if (existing) return Promise.resolve(existing.data);
  return apiRequest(path, { ...opts, method: 'GET' }).catch(() => null);
}

export function clearStaleStore() {
  lastGoodStore.clear();
  if (staleActive) {
    staleActive = false;
    notifyStaleListeners();
  }
}

export function setTokens(accessToken, refreshToken) {
  sessionTokens = {
    accessToken: accessToken || null,
    refreshToken: refreshToken || null,
  };
}

export function clearTokens() {
  sessionTokens = { accessToken: null, refreshToken: null };
  activeClientHeaderId = null;
  activeUserScope = 'anon';
  authPortalOverride = null;
  invalidateApiCache();
  clearStaleStore();
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem('sh_active_client_id');
      window.sessionStorage.removeItem('sh_auth_portal');
    } catch {
      // ignore storage error
    }
  }
}

export function setActiveClientHeaderId(clientId) {
  const nextId = clientId ? String(clientId) : null;
  if (nextId !== activeClientHeaderId) {
    invalidateApiCache();
    clearStaleStore();
  }
  activeClientHeaderId = nextId;
  if (typeof window !== 'undefined') {
    try {
      if (activeClientHeaderId) {
        window.sessionStorage.setItem('sh_active_client_id', activeClientHeaderId);
      } else {
        window.sessionStorage.removeItem('sh_active_client_id');
      }
    } catch {
      // ignore storage error
    }
  }
}

export function getStoredActiveClientId() {
  if (activeClientHeaderId) return Number(activeClientHeaderId);
  if (typeof window !== 'undefined') {
    try {
      const val = window.sessionStorage.getItem('sh_active_client_id');
      if (val) {
        activeClientHeaderId = val;
        return Number(val);
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export function getAccessToken() {
  return sessionTokens.accessToken;
}

export function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Attempts a token refresh using the HTTP-only session cookie (or an
 * in-memory refresh token). Returns true when fresh tokens were stored.
 * Only clears tokens on a definite 401/403 rejection from /auth/refresh,
 * never on transient network or 5xx errors.
 */
export async function refreshSessionTokens() {
  return tryRefreshToken();
}

let refreshPromise = null;
let sessionExpiredHandler = null;
let lastRefreshFailureCode = null;

export function setSessionExpiredHandler(handler) {
  sessionExpiredHandler = typeof handler === 'function' ? handler : null;
}

async function tryRefreshToken() {
  if (refreshPromise) return refreshPromise;

  lastRefreshFailureCode = null;
  refreshPromise = (async () => {
    try {
      const portal = getAuthPortal();
      const headers = { 'Content-Type': 'application/json' };
      if (portal) headers['x-auth-portal'] = portal;
      const body = {};
      if (sessionTokens.refreshToken) body.refreshToken = sessionTokens.refreshToken;
      if (portal) body.portal = portal;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 65_000);
      let res;
      try {
        res = await fetch(`${getApiBaseUrl()}/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (res.status === 401) {
        const errJson = await res.clone().json().catch(() => null);
        lastRefreshFailureCode = errJson?.error?.code || null;
        clearTokens();
        return false;
      }
      if (res.status === 403) {
        const errJson = await res.clone().json().catch(() => null);
        const code = errJson?.error?.code || null;
        if (code === 'ACCOUNT_DEACTIVATED' || code === 'CLIENT_INACTIVE' || code === 'ACCOUNT_INACTIVE') {
          lastRefreshFailureCode = code;
          clearTokens();
        }
        return false;
      }
      if (!res.ok) {
        // 5xx / transient error: do not clear tokens
        return false;
      }
      const json = await res.json().catch(() => null);
      if (!json?.success) {
        clearTokens();
        return false;
      }
      setTokens(json.data.accessToken, json.data.refreshToken);
      return true;
    } catch {
      // Network/abort error: do not wipe local session tokens
      return false;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

function buildAuthHeaders(auth, includeJsonContentType = true, clientIdOverride = null, extraHeaders = null) {
  const headers = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  const portal = getAuthPortal();
  if (portal) {
    headers['x-auth-portal'] = portal;
  }
  const shopSlug = getCurrentShopSlug();
  if (shopSlug) {
    headers['x-shop-slug'] = shopSlug;
  }
  if (auth && sessionTokens.accessToken) {
    headers.Authorization = `Bearer ${sessionTokens.accessToken}`;
  }
  const clientHeader =
    clientIdOverride === false ? null : (clientIdOverride || activeClientHeaderId || getStoredActiveClientId());
  if (auth && clientHeader) {
    headers['x-client-id'] = String(clientHeader);
  }
  if (extraHeaders && typeof extraHeaders === 'object') {
    Object.assign(headers, extraHeaders);
  }
  return headers;
}

function parseRetryAfterSeconds(headerValue) {
  if (!headerValue) return null;
  const trimmed = String(headerValue).trim();
  const asNum = Number(trimmed);
  if (Number.isFinite(asNum) && asNum >= 0) {
    return Math.ceil(asNum);
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(1, Math.ceil((parsedDate - Date.now()) / 1000));
  }
  return null;
}

function makeApiError(message, { code = 'API_ERROR', status = 500, requestId = null, retryAfterSeconds = null, field = null, details = null } = {}) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  err.requestId = requestId;
  err.retryAfterSeconds = retryAfterSeconds;
  err.field = field;
  err.details = details;
  return err;
}

async function fetchWithTimeout(url, init, timeoutMs, externalSignal) {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { credentials: 'include', ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      throw makeApiError('Request timed out. Please try again.', {
        code: 'TIMEOUT',
        status: 504,
      });
    }
    if (externalSignal?.aborted || err?.name === 'AbortError') {
      throw err;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw makeApiError('Check your internet connection and try again.', {
        code: 'OFFLINE',
        status: 0,
      });
    }
    throw makeApiError('Server is waking up, please wait a moment and try again.', {
      code: 'SERVER_WAKING',
      status: 503,
    });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function fetchWithRefresh(url, initFactory, auth, { timeoutMs = 65_000, signal = null } = {}) {
  let res = await fetchWithTimeout(url, initFactory(), timeoutMs, signal);

  if (res.status === 401 && auth) {
    const errJson = await res.clone().json().catch(() => null);
    const errCode = errJson?.error?.code || null;
    if (errCode === 'SESSION_REPLACED') {
      clearTokens();
      if (sessionExpiredHandler) {
        sessionExpiredHandler('SESSION_REPLACED', errJson?.error?.message || null);
      }
      return res;
    }

    const refreshed = await tryRefreshToken();
    if (refreshed) {
      res = await fetchWithTimeout(url, initFactory(), timeoutMs, signal);
    } else if (sessionExpiredHandler) {
      sessionExpiredHandler(lastRefreshFailureCode || errCode, errJson?.error?.message || null);
    }
  }
  return res;
}

async function safeParseResponse(res) {
  const requestId = res.headers?.get('x-request-id') || null;
  const retryAfterSeconds = parseRetryAfterSeconds(res.headers?.get('retry-after'));
  const contentType = String(res.headers?.get('content-type') || '').toLowerCase();

  let json = null;
  if (contentType.includes('application/json') || contentType.includes('+json')) {
    try {
      json = await res.json();
    } catch {
      json = null;
    }
  }

  if (!res.ok || !json?.success) {
    const errCode = json?.error?.code || (res.status >= 500 ? 'INTERNAL_ERROR' : 'API_ERROR');
    const errMsg =
      json?.error?.message ||
      json?.message ||
      (res.status >= 500 ? 'Something went wrong on our side.' : `Request failed with status ${res.status}`);
    throw makeApiError(errMsg, {
      code: errCode,
      status: res.status,
      requestId: json?.requestId || requestId,
      retryAfterSeconds: retryAfterSeconds ?? json?.error?.details?.retryAfterSeconds ?? null,
      field: json?.error?.field ?? null,
      details: json?.error?.details ?? null,
    });
  }

  return json;
}

const RETRY_DELAYS_MS = [1000, 2000, 4000];
const RETRYABLE_STATUSES = new Set([502, 503, 504]);

function isRetryableGetFailure(err) {
  if (!err) return false;
  if (err.code === 'OFFLINE' || err.code === 'TIMEOUT' || err.code === 'SERVER_WAKING') return true;
  if (typeof err.status === 'number' && RETRYABLE_STATUSES.has(err.status)) return true;
  return false;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function apiRequest(
  path,
  {
    method = 'GET',
    body = null,
    auth = false,
    fresh = false,
    clientId = null,
    timeoutMs = 65_000,
    signal = null,
    idempotencyKey = null,
    sendVerifyToken = null,
    headers = null,
    cacheTtlMs = null,
    silentSlow = false,
  } = {}
) {
  const upperMethod = String(method || 'GET').toUpperCase();
  const isGet = upperMethod === 'GET';
  const ttlMs = resolveCacheTtlMs(path, cacheTtlMs);
  const isCacheableGet = isGet && !fresh && ttlMs > 0;
  const cacheKey = buildCacheKey(path, { auth, clientId });
  const staleKey = cacheKey;

  if (isCacheableGet && !signal) {
    const cached = getCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < ttlMs) {
      return cached.data;
    }
    if (inflightGets.has(cacheKey)) {
      return inflightGets.get(cacheKey);
    }
  }

  const mergedExtraHeaders = {
    ...(headers && typeof headers === 'object' ? headers : {}),
    ...(idempotencyKey ? { 'Idempotency-Key': String(idempotencyKey) } : {}),
    ...(sendVerifyToken ? { 'x-send-verify-token': String(sendVerifyToken) } : {}),
  };
  const extraHeaders = Object.keys(mergedExtraHeaders).length > 0 ? mergedExtraHeaders : null;

  const exec = (async () => {
    let markedSlow = false;
    const slowTimer =
      !silentSlow && typeof window !== 'undefined'
        ? setTimeout(() => {
            markedSlow = true;
            activeSlowCount += 1;
            notifySlowListeners();
          }, 3500)
        : null;
    let lastErr;
    const maxAttempts = isGet && !signal ? RETRY_DELAYS_MS.length + 1 : 1;

    try {
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          const res = await fetchWithRefresh(
            `${getApiBaseUrl()}${path}`,
            () => ({
              method: upperMethod,
              headers: buildAuthHeaders(auth, true, clientId, extraHeaders),
              body: body ? JSON.stringify(body) : undefined,
              cache: 'no-store',
            }),
            auth,
            { timeoutMs, signal }
          );
          const json = await safeParseResponse(res);

          if (isGet && ttlMs > 0) {
            getCache.set(cacheKey, { ts: Date.now(), data: json });
          } else if (!isGet) {
            invalidateApiCache();
          }

          if (isGet) {
            lastGoodStore.set(staleKey, { ts: Date.now(), data: json });
            if (staleActive) {
              staleActive = false;
              notifyStaleListeners();
            }
          }

          return json;
        } catch (err) {
          lastErr = err;
          if (err?.name === 'AbortError' && signal?.aborted) {
            throw err;
          }
          if (attempt < maxAttempts - 1 && isRetryableGetFailure(err)) {
            await sleep(RETRY_DELAYS_MS[attempt]);
            continue;
          }
          break;
        }
      }

      if (isGet && isRetryableGetFailure(lastErr)) {
        const staleEntry = lastGoodStore.get(staleKey);
        if (staleEntry && Date.now() - staleEntry.ts < STALE_TTL_MS) {
          if (!staleActive) {
            staleActive = true;
            notifyStaleListeners();
          }
          return { ...staleEntry.data, stale: true };
        }
      }

      throw lastErr;
    } finally {
      if (slowTimer) clearTimeout(slowTimer);
      if (markedSlow) {
        activeSlowCount = Math.max(0, activeSlowCount - 1);
        notifySlowListeners();
      }
    }
  })();

  if (isCacheableGet && !signal) {
    inflightGets.set(cacheKey, exec);
    try {
      return await exec;
    } finally {
      inflightGets.delete(cacheKey);
    }
  }

  return exec;
}

export async function apiUpload(
  path,
  formData,
  { auth = true, timeoutMs = 60_000, signal = null, idempotencyKey = null, sendVerifyToken = null, headers = null } = {}
) {
  const mergedExtraHeaders = {
    ...(headers && typeof headers === 'object' ? headers : {}),
    ...(idempotencyKey ? { 'Idempotency-Key': String(idempotencyKey) } : {}),
    ...(sendVerifyToken ? { 'x-send-verify-token': String(sendVerifyToken) } : {}),
  };
  const extraHeaders = Object.keys(mergedExtraHeaders).length > 0 ? mergedExtraHeaders : null;
  const res = await fetchWithRefresh(
    `${getApiBaseUrl()}${path}`,
    () => ({
      method: 'POST',
      headers: buildAuthHeaders(auth, false, null, extraHeaders),
      body: formData,
      cache: 'no-store',
    }),
    auth,
    { timeoutMs, signal }
  );

  const json = await safeParseResponse(res);
  invalidateApiCache();
  return json;
}

export async function apiDownloadBlob(
  path,
  { method = 'GET', body = null, auth = true, clientId = null, timeoutMs = 120_000, signal = null } = {}
) {
  const res = await fetchWithRefresh(
    `${getApiBaseUrl()}${path}`,
    () => ({
      method,
      headers: buildAuthHeaders(auth, Boolean(body), clientId),
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    }),
    auth,
    { timeoutMs, signal }
  );

  const contentType = String(res.headers?.get('content-type') || '').toLowerCase();
  if (!res.ok || contentType.includes('application/json')) {
    const requestId = res.headers?.get('x-request-id') || null;
    const retryAfterSeconds = parseRetryAfterSeconds(res.headers?.get('retry-after'));
    let parsed = null;
    try {
      const text = await res.text();
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    throw makeApiError(
      parsed?.error?.message || parsed?.message || `Download failed (${res.status})`,
      {
        code: parsed?.error?.code || (res.status === 404 ? 'FILE_NOT_AVAILABLE' : 'DOWNLOAD_ERROR'),
        status: res.status,
        requestId: parsed?.requestId || requestId,
        retryAfterSeconds,
        field: parsed?.error?.field ?? null,
        details: parsed?.error?.details ?? null,
      }
    );
  }

  return res.blob();
}

// Fire-and-forget client error reporter (max 5/min client-side, never throws, no tokens/PII)
const clientErrorTimestamps = [];

export function reportClientError({
  message,
  name = 'Error',
  route,
  requestId = null,
  componentStack = null,
  appVersion = '1.4.0',
} = {}) {
  try {
    if (typeof window === 'undefined' || !message) return;
    const now = Date.now();
    while (clientErrorTimestamps.length && now - clientErrorTimestamps[0] > 60_000) {
      clientErrorTimestamps.shift();
    }
    if (clientErrorTimestamps.length >= 5) return;
    clientErrorTimestamps.push(now);

    const safeRoute = String(route || window.location.pathname || '/').split('?')[0].slice(0, 255);
    const safeMsg = String(message).slice(0, 500);
    const safeStack = componentStack ? String(componentStack).slice(0, 2000) : undefined;

    fetch(`${getApiBaseUrl()}/client-errors`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: String(name || 'Error').slice(0, 120),
        message: safeMsg,
        route: safeRoute,
        ...(requestId ? { requestId: String(requestId).slice(0, 64) } : {}),
        ...(safeStack ? { componentStack: safeStack } : {}),
        appVersion,
      }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // never throw from error reporter
  }
}
