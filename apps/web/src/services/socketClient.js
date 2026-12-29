'use client';

import { getAccessToken, getStoredActiveClientId as getActiveClientId } from './apiClient';

let socket = null;
let ioFactory = null;
let connectInFlight = null;
let connectEpoch = 0;
let everConnected = false;
let socketPaused = false;
let consecutiveErrors = 0;
const listeners = new Map();
const statusListeners = new Set();

function notifySocketStatus() {
  for (const cb of statusListeners) {
    try {
      cb({ everConnected, paused: socketPaused });
    } catch {
      // ignore
    }
  }
}

export function getSocketStatus() {
  return { everConnected, paused: socketPaused };
}

export function subscribeSocketStatus(cb) {
  if (typeof cb !== 'function') return () => {};
  statusListeners.add(cb);
  return () => statusListeners.delete(cb);
}

function resolveSocketOrigin() {
  if (typeof window !== 'undefined') {
    const { origin, hostname } = window.location;
    const isLocalHost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.localhost');
    if (!isLocalHost) {
      return origin;
    }
  }
  const base = String(process.env.NEXT_PUBLIC_API_BASE_URL || '').trim();
  if (base && !base.startsWith('/')) {
    return base.replace(/\/api\/v1\/?$/i, '');
  }
  return 'http://localhost:4000';
}

function attachAllListeners(sock) {
  for (const [event, cbs] of listeners.entries()) {
    for (const cb of cbs) {
      sock.off(event, cb);
      sock.on(event, cb);
    }
  }
}

// socket.io-client is heavy (~engine.io + parser). Load it lazily so pages
// that never open a realtime connection (e.g. the public landing page for
// anonymous visitors) don't pay for it in the initial bundle.
async function loadIo() {
  if (!ioFactory) {
    const mod = await import('socket.io-client');
    ioFactory = mod.io;
  }
  return ioFactory;
}

function isServerlessSocketUnsupported() {
  if (typeof window === 'undefined') return false;
  return process.env.NEXT_PUBLIC_DISABLE_SOCKET === 'true';
}

export function connectSocket(clientId = null) {
  if (typeof window === 'undefined') return null;
  if (isServerlessSocketUnsupported()) {
    socketPaused = true;
    return null;
  }
  const token = getAccessToken();
  if (!token) return socket;

  const targetClientId = clientId || getActiveClientId();

  if (socket) {
    if (targetClientId) {
      socket.emit('join:client', Number(targetClientId));
    }
    if (!socket.connected) {
      socket.connect();
    }
    return socket;
  }

  if (!connectInFlight) {
    const epoch = connectEpoch;
    connectInFlight = loadIo().then((io) => {
      connectInFlight = null;
      // A disconnect() (or token clear) may have happened while the chunk loaded.
      if (epoch !== connectEpoch || socket || !getAccessToken()) return socket;
      const origin = resolveSocketOrigin();
      const useWebSocketOnly = origin.includes('.vercel.app') || (typeof window !== 'undefined' && origin === window.location.origin && window.location.protocol === 'https:');
      socket = io(origin, {
        withCredentials: true,
        // Vercel Fluid Compute requires WebSocket transport directly (no HTTP long-polling).
        transports: useWebSocketOnly ? ['websocket'] : ['websocket', 'polling'],
        autoConnect: true,
        reconnection: true,
        reconnectionAttempts: 5,
        reconnectionDelay: 5000,
        reconnectionDelayMax: 30000,
        // Dynamic auth: evaluated on EVERY handshake (including reconnects), so a
        // rotated access token is always used instead of the stale one captured
        // at first connect.
        auth: (cb) =>
          cb({
            token: getAccessToken() || undefined,
            clientId: getActiveClientId() || undefined,
          }),
      });

      socket.on('connect', () => {
        everConnected = true;
        socketPaused = false;
        consecutiveErrors = 0;
        notifySocketStatus();
        const cid = getActiveClientId();
        if (cid) socket?.emit('join:client', Number(cid));
      });

      socket.on('disconnect', () => {
        if (everConnected) {
          socketPaused = true;
          notifySocketStatus();
        }
      });

      socket.on('connect_error', (err) => {
        consecutiveErrors += 1;
        const code = err?.data?.code;
        if (
          !getAccessToken() ||
          code === 'UNAUTHENTICATED' ||
          code === 'SESSION_REVOKED' ||
          code === 'TOKEN_EXPIRED' ||
          (!everConnected && consecutiveErrors >= 3)
        ) {
          disconnectSocket();
          return;
        }
        if (everConnected) {
          socketPaused = true;
          notifySocketStatus();
        }
      });

      attachAllListeners(socket);
      return socket;
    });
  }

  // Returns null while the socket.io chunk is still loading; any callbacks
  // registered via subscribeSocket() are replayed by attachAllListeners().
  return socket;
}

export function disconnectSocket() {
  connectEpoch += 1;
  everConnected = false;
  socketPaused = false;
  notifySocketStatus();
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

export function subscribeSocket(event, callback) {
  if (!event || typeof callback !== 'function') return () => {};
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(callback);

  const sock = connectSocket();
  if (sock) {
    sock.off(event, callback);
    sock.on(event, callback);
  }

  return () => unsubscribeSocket(event, callback);
}

export function unsubscribeSocket(event, callback) {
  const cbs = listeners.get(event);
  if (cbs) {
    cbs.delete(callback);
    if (cbs.size === 0) listeners.delete(event);
  }
  if (socket) {
    socket.off(event, callback);
  }
}

export const socketClient = {
  connect: connectSocket,
  disconnect: disconnectSocket,
  subscribe: subscribeSocket,
  unsubscribe: unsubscribeSocket,
};

export default socketClient;
