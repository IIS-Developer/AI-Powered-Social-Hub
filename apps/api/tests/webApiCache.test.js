import test from 'node:test';
import assert from 'node:assert/strict';
import {
  apiRequest,
  buildCacheKey,
  clearGetCache,
  clearTokens,
  getCachedResponse,
  invalidateApiCache,
  resolveCacheTtlMs,
  setActiveClientHeaderId,
  setActiveUserScope,
} from '../../web/src/services/apiClient.js';

test('resolveCacheTtlMs enforces tiered TTLs and no-cache for auth/qr/jobs', () => {
  assert.equal(resolveCacheTtlMs('/auth/me'), 0);
  assert.equal(resolveCacheTtlMs('/whatsapp/1/qr'), 0);
  assert.equal(resolveCacheTtlMs('/pdf/jobs/42'), 0);
  assert.equal(resolveCacheTtlMs('/campaigns/1/progress'), 0);

  assert.equal(resolveCacheTtlMs('/config/fields'), 5 * 60_000);
  assert.equal(resolveCacheTtlMs('/pdf/templates'), 5 * 60_000);
  assert.equal(resolveCacheTtlMs('/roles'), 5 * 60_000);
  assert.equal(resolveCacheTtlMs('/message-templates'), 5 * 60_000);
  assert.equal(resolveCacheTtlMs('/admin/clients'), 5 * 60_000);

  assert.equal(resolveCacheTtlMs('/contacts?page=1&limit=20'), 60_000);
  assert.equal(resolveCacheTtlMs('/campaigns'), 60_000);
});

test('buildCacheKey isolates by client scope, user scope, and path, and clears on switch/logout', async () => {
  clearTokens();
  const originalFetch = global.fetch;
  let fetchCalls = 0;

  global.fetch = async (url) => {
    fetchCalls += 1;
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ success: true, data: { url, call: fetchCalls } }),
    };
  };

  try {
    setActiveUserScope('user-1');
    setActiveClientHeaderId('10');
    const key1 = buildCacheKey('/contacts', { auth: true });
    assert.equal(key1, '10:user-1:/contacts');

    const res1 = await apiRequest('/contacts', { auth: true });
    assert.equal(res1.data.call, 1);

    // Second GET hits cache (no extra fetch)
    const cached1 = getCachedResponse('/contacts', { auth: true });
    assert.ok(cached1);
    assert.equal(cached1.data.data.call, 1);
    assert.equal(cached1.isStale, false);

    // Switching x-client-id clears cache and changes key
    setActiveClientHeaderId('20');
    assert.equal(buildCacheKey('/contacts', { auth: true }), '20:user-1:/contacts');
    assert.equal(getCachedResponse('/contacts', { auth: true }), null);

    // Switching user clears cache and changes key
    await apiRequest('/contacts', { auth: true });
    assert.equal(fetchCalls, 2);
    setActiveUserScope('user-2');
    assert.equal(buildCacheKey('/contacts', { auth: true }), '20:user-2:/contacts');
    assert.equal(getCachedResponse('/contacts', { auth: true }), null);

    // Mutations invalidate cache
    await apiRequest('/contacts', { auth: true });
    assert.equal(fetchCalls, 3);
    assert.ok(getCachedResponse('/contacts', { auth: true }));

    await apiRequest('/contacts', { method: 'POST', body: { name: 'Test' }, auth: true });
    assert.equal(getCachedResponse('/contacts', { auth: true }), null);

    // clearGetCache by prefix works with multi-colon keys
    await apiRequest('/contacts?page=1', { auth: true });
    await apiRequest('/campaigns', { auth: true });
    clearGetCache('/contacts');
    assert.equal(getCachedResponse('/contacts?page=1', { auth: true }), null);
    assert.ok(getCachedResponse('/campaigns', { auth: true }));

    // clearTokens wipes everything
    clearTokens();
    assert.equal(getCachedResponse('/campaigns', { auth: true }), null);
  } finally {
    invalidateApiCache();
    global.fetch = originalFetch;
  }
});
