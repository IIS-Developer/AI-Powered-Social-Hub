const TTL_MS = 60_000;
const MAX_ENTRIES = 500;
const cache = new Map();

function makeKey(actorType, userId) {
  return `${actorType}:${Number(userId)}`;
}

export function getAuthContextCache(actorType, userId) {
  const key = makeKey(actorType, userId);
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts >= TTL_MS) {
    cache.delete(key);
    return null;
  }
  // Refresh LRU order
  cache.delete(key);
  cache.set(key, entry);
  return entry;
}

export function setAuthContextCache(actorType, userId, { clientId, permissions, enabledModules }) {
  const key = makeKey(actorType, userId);
  if (cache.has(key)) cache.delete(key);
  while (cache.size >= MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
  cache.set(key, {
    ts: Date.now(),
    clientId: clientId ? Number(clientId) : null,
    permissions: [...permissions],
    enabledModules: [...enabledModules],
  });
}

export function invalidateAuthContextUser(userId, actorType = 'client_user') {
  if (!userId) return;
  cache.delete(makeKey(actorType, userId));
}

export function invalidateAuthContextClient(clientId = null) {
  if (!clientId) {
    cache.clear();
    return;
  }
  const target = Number(clientId);
  for (const [key, entry] of cache.entries()) {
    if (entry.clientId === target) {
      cache.delete(key);
    }
  }
}
