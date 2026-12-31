'use client';

import '@ant-design/v5-patch-for-react-19';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  apiRequest,
  clearTokens,
  getAccessToken,
  getStoredActiveClientId,
  refreshSessionTokens,
  setActiveClientHeaderId,
  setActiveUserScope,
  setAuthPortal,
  setSessionExpiredHandler,
  setTokens,
} from '../services/apiClient';
import { getCurrentShopSlug } from '../lib/domain';
import { notifyWarning } from '../lib/notify';
import { socketClient } from '../services/socketClient';

const AuthContext = createContext(null);

function detectClientDeviceName() {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = String(navigator.userAgent || '');
  let os = 'Web Browser';
  if (/iPhone|iPad|iPod|iOS/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Macintosh|Mac OS/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = '';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/SamsungBrowser/i.test(ua)) browser = 'Samsung Internet';
  else if (/Chrome\/|CriOS/i.test(ua)) browser = 'Chrome';
  else if (/Firefox\/|FxiOS/i.test(ua)) browser = 'Firefox';
  else if (/Safari/i.test(ua) && !/Chrome|Chromium/i.test(ua)) browser = 'Safari';

  return browser && os !== 'Web Browser' ? `${browser} on ${os}` : os;
}

// ---------------------------------------------------------------------------
// Auth-sync channel helpers
// ---------------------------------------------------------------------------
// We broadcast small event signals across same-origin tabs via two mechanisms:
//   1. BroadcastChannel('socialhub-auth') — instant, same-origin only.
//   2. localStorage key 'sh_auth_event' — fallback for older browsers;
//      the `storage` event fires in every other tab on write.
//
// Payloads are plain objects: { type, userId, clientSlug, ts }
// We never put tokens in these signals.

const AUTH_CHANNEL = 'socialhub-auth';
const AUTH_STORAGE_KEY = 'sh_auth_event';
const SESSION_HINT_KEY = 'sh_session_hint';

function hasSessionHint() {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SESSION_HINT_KEY) === '1';
  } catch {
    return true;
  }
}

function setSessionHint() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SESSION_HINT_KEY, '1');
  } catch {
    // ignore
  }
}

function clearSessionHint() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SESSION_HINT_KEY);
  } catch {
    // ignore
  }
}

function broadcastAuthEvent(type, user) {
  const payload = {
    type,
    userId: user?.id ?? null,
    clientSlug: user?.clientCode ?? null,
    role: user?.role ?? null,
    portal: user ? (user.role === 'super_admin' ? 'admin' : 'client') : null,
    ts: Date.now(),
  };
  // BroadcastChannel (preferred)
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel(AUTH_CHANNEL);
      ch.postMessage(payload);
      ch.close();
    } catch {
      // ignore — Safari private mode
    }
  }
  // localStorage fallback
  try {
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
}

/** Returns true when two users are from different accounts. */
function isConflict(incoming, current) {
  if (!current || !incoming) return false;
  if (incoming.userId !== current.id) return true;
  if (incoming.clientSlug !== (current.clientCode ?? null)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// AuthProvider
// ---------------------------------------------------------------------------

export function AuthProvider({ children }) {
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [limits, setLimits] = useState(null);
  const [clientsList, setClientsList] = useState([]);
  const [activeClientId, setActiveClientIdState] = useState(null);
  const [loading, setLoading] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  // Amber warning message shown on login pages after a forced sign-out.
  const [conflictWarning, setConflictWarning] = useState(null);

  // Keep a ref to the current user so event handlers can read it without
  // capturing a stale closure.
  const userRef = useRef(null);
  const sessionEstablishedAtRef = useRef(0);
  const lastSessionCheckAtRef = useRef(0);
  const inflightRestoreRef = useRef(null);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const selectClientContext = useCallback((clientId) => {
    const parsed = clientId ? Number(clientId) : null;
    setActiveClientIdState(parsed);
    setActiveClientHeaderId(parsed);
  }, []);

  const refreshClientsForSuperAdmin = useCallback(async () => {
    try {
      const res = await apiRequest('/admin/clients', { auth: true });
      const list = res.data || [];
      setClientsList(list);
      const storedId = getStoredActiveClientId();
      setActiveClientIdState((prev) => {
        const candidate = prev || storedId;
        const valid = candidate && list.some((c) => Number(c.id) === Number(candidate)) ? Number(candidate) : null;
        const firstActive = list.find((c) => c.status === 'active');
        const chosen = valid || (firstActive?.id ? Number(firstActive.id) : null) || (list[0]?.id ? Number(list[0].id) : null);
        setActiveClientHeaderId(chosen);
        return chosen;
      });
      return list;
    } catch {
      return [];
    }
  }, []);

  // -------------------------------------------------------------------------
  // clearLocalSession — wipes all in-memory and storage auth state without
  // calling the server logout endpoint (used when we're already logged out or
  // the server revoked us from another tab).
  // -------------------------------------------------------------------------
  const clearLocalSession = useCallback(() => {
    socketClient.disconnect();
    clearTokens();
    setUser(null);
    setLimits(null);
    setClientsList([]);
    setActiveClientIdState(null);
    setAuthReady(true);
  }, []);

  const handleSessionReplaced = useCallback(() => {
    const currentUser = userRef.current;
    const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
    const isSuperAdmin =
      currentUser?.role === 'super_admin' ||
      pathname.startsWith('/admin') ||
      pathname.startsWith('/super-admin');
    const pathShopSlug = pathname.match(/^\/shop\/([^/]+)/)?.[1] || null;
    const shopSlug = getCurrentShopSlug() || pathShopSlug || currentUser?.clientCode || null;
    const loginPath = isSuperAdmin
      ? '/admin/login'
      : shopSlug
        ? `/shop/${shopSlug}`
        : '/login';

    clearSessionHint();
    clearLocalSession();
    const msg = 'Signed out — this account was logged in on another device.';
    setConflictWarning(msg);
    notifyWarning('Signed out', msg);
    if (pathname !== loginPath) {
      router.replace(loginPath);
    }
  }, [clearLocalSession, router]);

  const restoreSession = useCallback(async () => {
    if (inflightRestoreRef.current) {
      return inflightRestoreRef.current;
    }
    const exec = (async () => {
      try {
        if (!getAccessToken()) {
          if (!hasSessionHint()) {
            // Pre-warm the backend in the background while the user is on the login/landing page
            // so Sign In responds immediately instead of hitting a cold-start wait.
            if (typeof window !== 'undefined') {
              fetch('/api/v1/health', { credentials: 'include' }).catch(() => {});
            }
            clearLocalSession();
            return null;
          }
          const refreshed = await refreshSessionTokens();
          if (!refreshed) {
            clearSessionHint();
            clearLocalSession();
            return null;
          }
        }
        const meRes = await apiRequest('/auth/me', { auth: true, fresh: true });
        const meUser = meRes.data?.user || null;
        if (meUser) setSessionHint();
        if (meUser?.role === 'super_admin') {
          setAuthPortal('admin');
          await refreshClientsForSuperAdmin();
        } else if (meUser?.clientId) {
          setAuthPortal('client');
          selectClientContext(meUser.clientId);
        }
        sessionEstablishedAtRef.current = Date.now();
        setActiveUserScope(meUser?.id || null);
        setUser(meUser);
        setLimits(meRes.data?.limits || null);
        socketClient.connect(meUser?.role === 'super_admin' ? null : meUser?.clientId);
        return meUser;
      } catch (err) {
        if (err?.code === 'SESSION_REPLACED') {
          handleSessionReplaced();
          return null;
        }
        const isAuthFailure =
          err?.status === 401 ||
          err?.code === 'UNAUTHENTICATED' ||
          err?.code === 'SESSION_REVOKED' ||
          err?.code === 'SESSION_REPLACED' ||
          err?.code === 'INVALID_REFRESH_TOKEN' ||
          err?.code === 'ACCOUNT_DEACTIVATED' ||
          err?.code === 'CLIENT_INACTIVE' ||
          err?.code === 'ACCOUNT_INACTIVE';
        if (isAuthFailure) {
          clearSessionHint();
          clearLocalSession();
        }
        return null;
      } finally {
        setAuthReady(true);
        inflightRestoreRef.current = null;
      }
    })();
    inflightRestoreRef.current = exec;
    return exec;
  }, [refreshClientsForSuperAdmin, selectClientContext, clearLocalSession, handleSessionReplaced]);

  // -------------------------------------------------------------------------
  // handleIncomingAuthEvent — called by both BroadcastChannel and storage
  // listeners with a normalised payload object.
  // -------------------------------------------------------------------------
  const handleIncomingAuthEvent = useCallback(
    (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const current = userRef.current;

      const sameScope =
        !payload.role ||
        !current ||
        (payload.role === 'super_admin') === (current.role === 'super_admin');

      if (payload.type === 'logout') {
        // Another tab signed out of the exact same account. Clear this tab too.
        if (
          current &&
          sameScope &&
          current.id === payload.userId &&
          (current.clientCode ?? null) === (payload.clientSlug ?? null)
        ) {
          clearLocalSession();
          setConflictWarning(null);
        }
        return;
      }

      if (payload.type === 'account_switched' || payload.type === 'login') {
        // Never auto-login an idle/logged-out tab when another tab signs in.
        if (!current || !sameScope) {
          return;
        }
        // A different account in the same portal scope just logged in elsewhere.
        // Only clear this older tab's local React state—NEVER call POST /auth/logout
        // because that would revoke the newly signed-in account's cookie/session.
        if (isConflict(payload, current)) {
          clearLocalSession();
          setConflictWarning(
            'Another account is now active in this browser window. Use Incognito or a separate browser profile to stay signed in to two accounts at once.'
          );
        }
      }
    },
    [clearLocalSession]
  );

  // -------------------------------------------------------------------------
  // Mount effect: session restore + event listeners
  // -------------------------------------------------------------------------
  useEffect(() => {
    setSessionExpiredHandler((code) => {
      if (code === 'SESSION_REPLACED') {
        handleSessionReplaced();
        return;
      }
      clearLocalSession();
    });

    restoreSession();

    // --- BroadcastChannel listener ---
    let bc = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel(AUTH_CHANNEL);
        bc.onmessage = (evt) => handleIncomingAuthEvent(evt.data);
      } catch {
        bc = null;
      }
    }

    // --- localStorage storage event (cross-tab fallback) ---
    const handleStorageEvent = (event) => {
      if (event.key !== AUTH_STORAGE_KEY) return;
      try {
        const payload = JSON.parse(event.newValue);
        handleIncomingAuthEvent(payload);
      } catch {
        // ignore malformed
      }
    };

    // --- pageshow: bfcache restore ---
    const handlePageShow = (event) => {
      if (event.persisted) {
        setAuthReady(false);
        restoreSession();
      }
    };

    // --- visibilitychange / focus: stale-tab check ---
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const current = userRef.current;
      if (!current) return; // already logged out, nothing to check
      try {
        const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
        if (raw) {
          const latest = JSON.parse(raw);
          const sameScope =
            !latest?.role || (latest.role === 'super_admin') === (current.role === 'super_admin');
          if (
            latest?.type === 'account_switched' &&
            Number(latest?.ts || 0) > sessionEstablishedAtRef.current &&
            sameScope &&
            isConflict(latest, current)
          ) {
            clearLocalSession();
            setConflictWarning(
              'Another account is now active in this browser window. Use Incognito or a separate browser profile to stay signed in to two accounts at once.'
            );
            return;
          }
        }
      } catch {
        // ignore storage parse error
      }
      // If the access token disappeared from memory or is nearing 15m expiry,
      // proactively refresh using the existing single-flight refresh helper.
      if (!getAccessToken()) {
        restoreSession();
      } else {
        if (Date.now() - lastSessionCheckAtRef.current >= 10_000) {
          lastSessionCheckAtRef.current = Date.now();
          apiRequest('/auth/me', { auth: true, fresh: true }).catch(() => {});
        }
        if (Date.now() - sessionEstablishedAtRef.current >= 12 * 60 * 1000) {
          refreshSessionTokens()
            .then((ok) => {
              if (ok) sessionEstablishedAtRef.current = Date.now();
            })
            .catch(() => {});
        }
      }
    };

    const unsubSessionReplaced = socketClient.subscribe('session:replaced', (payload) => {
      const current = userRef.current;
      if (!current) return;
      if (payload?.newSessionId && current.sessionId && Number(payload.newSessionId) === Number(current.sessionId)) {
        return;
      }
      handleSessionReplaced();
    });

    const sessionHeartbeatTimer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (!userRef.current || !getAccessToken()) return;
      if (Date.now() - lastSessionCheckAtRef.current < 15_000) return;
      lastSessionCheckAtRef.current = Date.now();
      apiRequest('/auth/me', { auth: true, fresh: true }).catch(() => {});
    }, 20_000);

    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('storage', handleStorageEvent);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      setSessionExpiredHandler(null);
      unsubSessionReplaced();
      window.clearInterval(sessionHeartbeatTimer);
      if (bc) {
        bc.onmessage = null;
        bc.close();
      }
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('storage', handleStorageEvent);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [restoreSession, clearLocalSession, handleIncomingAuthEvent, handleSessionReplaced]);

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------
  const getOrCreateDeviceFingerprint = () => {
    if (typeof window === 'undefined') return undefined;
    try {
      let fp = window.localStorage.getItem('sh_device_fp');
      if (!fp) {
        fp =
          typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        window.localStorage.setItem('sh_device_fp', fp);
      }
      return fp;
    } catch {
      return undefined;
    }
  };

  // -------------------------------------------------------------------------
  // login
  // -------------------------------------------------------------------------
  const login = useCallback(
    async ({ email, password, clientCode, replaceOldest = false, portal }) => {
      setLoading(true);
      try {
        const res = await apiRequest('/auth/login', {
          method: 'POST',
          body: {
            email: email?.trim(),
            password,
            clientCode: clientCode?.trim() || undefined,
            deviceName: detectClientDeviceName(),
            deviceFingerprint: getOrCreateDeviceFingerprint(),
            replaceOldest: Boolean(replaceOldest),
            portal: portal || undefined,
          },
        });
        setTokens(res.data.accessToken, res.data.refreshToken);
        setSessionHint();
        setAuthPortal(res.data.user.role === 'super_admin' ? 'admin' : 'client');
        setUser(res.data.user);

        if (res.data.user.role === 'super_admin') {
          await refreshClientsForSuperAdmin();
        } else {
          selectClientContext(res.data.user.clientId);
        }

        try {
          const meRes = await apiRequest('/auth/me', { auth: true, fresh: true });
          setUser(meRes.data.user);
          setLimits(meRes.data.limits || null);
        } catch {
          setLimits(null);
        }

        // Broadcast account switch so older tabs in the same portal clear stale UI
        // without revoking this newly created session.
        sessionEstablishedAtRef.current = Date.now();
        broadcastAuthEvent('account_switched', res.data.user);
        setAuthReady(true);
        setConflictWarning(null);
        socketClient.connect(res.data.user.role === 'super_admin' ? null : res.data.user.clientId);
        return res.data.user;
      } finally {
        setLoading(false);
      }
    },
    [refreshClientsForSuperAdmin, selectClientContext]
  );

  // -------------------------------------------------------------------------
  // logout
  // -------------------------------------------------------------------------
  const logout = useCallback(async () => {
    const currentUser = userRef.current;
    try {
      await apiRequest('/auth/logout', { method: 'POST', auth: true });
    } catch {
      // Clear local session even if server already expired token
    } finally {
      clearSessionHint();
      clearLocalSession();
      // Broadcast so other tabs clear immediately.
      broadcastAuthEvent('logout', currentUser);
    }
  }, [clearLocalSession]);

  // -------------------------------------------------------------------------
  // refreshProfile
  // -------------------------------------------------------------------------
  const refreshProfile = useCallback(async () => {
    const meRes = await apiRequest('/auth/me', { auth: true });
    setUser(meRes.data.user);
    setLimits(meRes.data.limits || null);
    if (meRes.data.user?.role === 'super_admin') {
      await refreshClientsForSuperAdmin();
    }
    return meRes.data;
  }, [refreshClientsForSuperAdmin]);

  const clearConflictWarning = useCallback(() => setConflictWarning(null), []);

  const contextValue = useMemo(
    () => ({
      user,
      limits,
      clientsList,
      activeClientId,
      selectClientContext,
      refreshClientsForSuperAdmin,
      loading,
      authReady,
      login,
      logout,
      refreshProfile,
      restoreSession,
      conflictWarning,
      clearConflictWarning,
      clearLocalSession,
    }),
    [
      user,
      limits,
      clientsList,
      activeClientId,
      selectClientContext,
      refreshClientsForSuperAdmin,
      loading,
      authReady,
      login,
      logout,
      refreshProfile,
      restoreSession,
      conflictWarning,
      clearConflictWarning,
      clearLocalSession,
    ]
  );

  return <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
