'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, getCachedResponse } from '../services/apiClient';

/**
 * Stale-While-Revalidate GET hook backed by apiClient's tenant/user-scoped cache.
 * Renders cached data immediately (loading=false) and silently revalidates if stale.
 */
export function useCachedGet(
  path,
  { enabled = true, auth = true, clientId = null, cacheTtlMs = null, onData = null } = {}
) {
  const initialCached = enabled && path ? getCachedResponse(path, { auth, clientId, allowStale: true, cacheTtlMs }) : null;
  const [data, setData] = useState(() => initialCached?.data ?? null);
  const [loading, setLoading] = useState(() => Boolean(enabled && path && !initialCached));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const onDataRef = useRef(onData);

  useEffect(() => {
    onDataRef.current = onData;
  }, [onData]);

  const fetchNow = useCallback(
    async ({ forceFresh = false, showSpinner = false } = {}) => {
      if (!enabled || !path) return null;
      if (showSpinner) setLoading(true);
      else setRefreshing(true);
      setError(null);
      try {
        const res = await apiRequest(path, { auth, clientId, cacheTtlMs, fresh: forceFresh });
        setData(res);
        if (onDataRef.current) onDataRef.current(res);
        return res;
      } catch (err) {
        setError(err);
        return null;
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [enabled, path, auth, clientId, cacheTtlMs]
  );

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (!enabled || !path) {
        setLoading(false);
        return;
      }

      const cached = getCachedResponse(path, { auth, clientId, allowStale: true, cacheTtlMs });
      if (cached) {
        setData(cached.data);
        setLoading(false);
        if (onDataRef.current) onDataRef.current(cached.data);
        if (!cached.isStale) {
          return;
        }
      } else {
        setLoading(true);
      }

      setRefreshing(Boolean(cached));
      apiRequest(path, { auth, clientId, cacheTtlMs, fresh: Boolean(cached?.isStale) })
        .then((res) => {
          if (cancelled) return;
          setData(res);
          setError(null);
          setLoading(false);
          setRefreshing(false);
          if (onDataRef.current) onDataRef.current(res);
        })
        .catch((err) => {
          if (cancelled) return;
          setError(err);
          setLoading(false);
          setRefreshing(false);
        });
    });

    return () => {
      cancelled = true;
    };
  }, [enabled, path, auth, clientId, cacheTtlMs]);

  const refresh = useCallback(() => fetchNow({ forceFresh: true, showSpinner: false }), [fetchNow]);

  return { data, setData, loading, refreshing, error, refresh };
}
