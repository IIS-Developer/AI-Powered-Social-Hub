const CHART_CACHE_TTL_MS = 60_000;

const adminChartCache = new Map();
const clientChartCache = new Map();

export function getAdminChartsCache(days) {
  const hit = adminChartCache.get(days);
  if (hit && Date.now() - hit.at < CHART_CACHE_TTL_MS) {
    return hit.data;
  }
  return null;
}

export function setAdminChartsCache(days, data) {
  adminChartCache.set(days, { at: Date.now(), data });
}

export function invalidateAdminChartsCache() {
  adminChartCache.clear();
}

export function getClientChartsCache(cacheKey) {
  const hit = clientChartCache.get(cacheKey);
  if (hit && Date.now() - hit.at < CHART_CACHE_TTL_MS) {
    return hit.data;
  }
  return null;
}

export function setClientChartsCache(cacheKey, data) {
  if (clientChartCache.size > 300) {
    clientChartCache.clear();
  }
  clientChartCache.set(cacheKey, { at: Date.now(), data });
}

/**
 * Invalidates all cached chart responses for a specific client tenant,
 * plus the platform-wide Super Admin chart cache (since tenant mutations
 * affect platform totals, top clients, and activity series).
 */
export function invalidateClientChartsCache(clientId = null) {
  invalidateAdminChartsCache();
  if (clientId == null) {
    clientChartCache.clear();
    return;
  }
  const prefix = `${Number(clientId)}:`;
  for (const key of clientChartCache.keys()) {
    if (key.startsWith(prefix)) {
      clientChartCache.delete(key);
    }
  }
}
