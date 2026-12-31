'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, getCachedResponse } from '../../services/apiClient';

const DEFAULT_PAGE_SIZE = 20;

/**
 * Server-side table data hook for AppTable's serverPagination/onTableChange mode.
 *
 * Usage:
 *   const { items, total, loading, tableParams, refetch, setQuery } =
 *     useServerTable('/contacts', { extraParams, mapData, enabled });
 *   <AppTable serverPagination={tableParams} onTableChange={handleTableChange}
 *             dataSource={items} loading={loading} />
 *
 * - `endpoint`: API path (e.g. '/contacts'); `page`, `limit`, `q`, `sortBy`,
 *   `sortOrder` are appended automatically.
 * - `extraParams`: object merged into query (e.g. { groupId, status }).
 * - `mapData`: optional fn(res.data) -> array when the endpoint returns a
 *   plain array instead of the {items,pagination} envelope.
 * - `enabled`: gate fetching (e.g. waits for user/workspace).
 */
export function useServerTable(endpoint, { extraParams = {}, mapData, enabled = true, deps = [] } = {}) {
  const [state, setState] = useState({ page: 1, pageSize: DEFAULT_PAGE_SIZE, sortBy: null, sortOrder: null, q: '' });
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [nonce, setNonce] = useState(0);
  const seq = useRef(0);
  const mapDataRef = useRef(mapData);
  useEffect(() => {
    mapDataRef.current = mapData;
  }, [mapData]);

  const extraKey = JSON.stringify(extraParams);
  const depsKey = JSON.stringify(deps);

  const fetchPage = useCallback(async () => {
    if (!enabled || !endpoint) return;
    const mySeq = ++seq.current;
    const params = new URLSearchParams();
    params.set('page', String(state.page));
    params.set('limit', String(state.pageSize));
    params.set('paginated', '1');
    if (state.q) params.set('q', state.q);
    if (state.sortBy && state.sortOrder) {
      params.set('sortBy', state.sortBy);
      params.set('sortOrder', state.sortOrder);
    }
    const extras = JSON.parse(extraKey);
    Object.entries(extras).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
    });
    const requestPath = `${endpoint}?${params.toString()}`;
    const applyResponse = (res) => {
      const d = res?.data;
      if (d && Array.isArray(d.items)) {
        setItems(d.items);
        setTotal(d.pagination?.total ?? d.items.length);
      } else {
        const arr = mapDataRef.current ? mapDataRef.current(d) : (Array.isArray(d) ? d : []);
        setItems(arr);
        setTotal(arr.length);
      }
    };

    const cached = getCachedResponse(requestPath, { auth: true, allowStale: true });
    if (cached) {
      applyResponse(cached.data);
      setError(null);
      setLoading(false);
      if (!cached.isStale) return;
    } else {
      setLoading(true);
    }

    try {
      const res = await apiRequest(requestPath, { auth: true, fresh: Boolean(cached?.isStale) });
      if (mySeq !== seq.current) return;
      setError(null);
      applyResponse(res);
    } catch (err) {
      if (mySeq === seq.current) {
        setError(err);
        if (!cached) {
          setItems([]);
          setTotal(0);
        }
      }
    } finally {
      if (mySeq === seq.current) setLoading(false);
    }
  }, [endpoint, state.page, state.pageSize, state.q, state.sortBy, state.sortOrder, extraKey, enabled]);

 useEffect(() => {
    let active = true;
    void depsKey;
    void nonce;
    queueMicrotask(() => {
      if (active) fetchPage();
    });
    return () => {
      active = false;
    };
  }, [fetchPage, depsKey, nonce]);

  const handleTableChange = useCallback(({ page, pageSize, sortBy, sortOrder }) => {
    const nextSortOrder = sortOrder || null;
    const nextSortBy = nextSortOrder ? (sortBy ?? null) : null;
    setState((s) => ({
      ...s,
      page: page ?? 1,
      pageSize: pageSize ?? s.pageSize,
      sortBy: nextSortBy,
      sortOrder: nextSortOrder,
    }));
  }, []);

  const setQuery = useCallback((q) => {
    const nextQ = String(q || '').trim();
    setState((s) => (s.q === nextQ ? s : { ...s, q: nextQ, page: 1 }));
  }, []);

  const refetch = useCallback(() => setNonce((n) => n + 1), []);

  return {
    items,
    setItems,
    total,
    loading,
    error,
    tableParams: { current: state.page, pageSize: state.pageSize, total },
    handleTableChange,
    setQuery,
    refetch,
    query: state.q,
  };
}

export default useServerTable;
