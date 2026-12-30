import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLIENT_LIMIT_BOUNDS,
  clientLimitsSchema,
  createClientLimitsSchema,
  DEFAULT_CLIENT_LIMITS,
} from '@social-hub/shared';
import {
  getAdminChartsCache,
  getClientChartsCache,
  invalidateAdminChartsCache,
  invalidateClientChartsCache,
  setAdminChartsCache,
  setClientChartsCache,
} from '../src/services/chartCache.service.js';
import { parsePositiveIntId } from '../src/utils/params.js';
import { errorHandler } from '../src/middlewares/error.middleware.js';

test('createClientLimitsSchema uses defaults when omitted and accepts custom positive quotas', () => {
  const defaults = createClientLimitsSchema.parse({});
  assert.deepEqual(defaults, DEFAULT_CLIENT_LIMITS);

  const custom = createClientLimitsSchema.parse({
    maxUsers: 5,
    maxDevicesPerUser: 2,
    maxWhatsappAccounts: 1,
    maxMonthlyMessages: 250,
    maxMonthlyPdfs: 100,
    maxStorageMb: 512,
  });
  assert.equal(custom.maxUsers, 5);
  assert.equal(custom.maxMonthlyMessages, 250);
});

test('clientLimitsSchema rejects negative, zero, decimal, non-numeric, and overflow values', () => {
  assert.throws(() =>
    clientLimitsSchema.parse({ ...DEFAULT_CLIENT_LIMITS, maxUsers: 0 })
  );
  assert.throws(() =>
    clientLimitsSchema.parse({ ...DEFAULT_CLIENT_LIMITS, maxMonthlyMessages: -10 })
  );
  assert.throws(() =>
    clientLimitsSchema.parse({ ...DEFAULT_CLIENT_LIMITS, maxUsers: 2.5 })
  );
  assert.throws(() =>
    clientLimitsSchema.parse({ ...DEFAULT_CLIENT_LIMITS, maxUsers: '5' })
  );
  assert.throws(() =>
    clientLimitsSchema.parse({
      ...DEFAULT_CLIENT_LIMITS,
      maxUsers: CLIENT_LIMIT_BOUNDS.maxUsers.max + 1,
    })
  );
});

test('chartCache invalidation clears admin and tenant chart caches immediately', () => {
  invalidateClientChartsCache();
  setAdminChartsCache(30, { clientsByStatus: [{ status: 'active', count: 3 }] });
  setClientChartsCache('12:client_admin:5:30:11111', { messagesPerDay: { sent: [1], failed: [0] } });
  setClientChartsCache('99:client_admin:8:30:11111', { messagesPerDay: { sent: [2], failed: [0] } });

  assert.ok(getAdminChartsCache(30));
  assert.ok(getClientChartsCache('12:client_admin:5:30:11111'));

  invalidateClientChartsCache(12);
  assert.equal(getAdminChartsCache(30), null);
  assert.equal(getClientChartsCache('12:client_admin:5:30:11111'), null);
  assert.ok(getClientChartsCache('99:client_admin:8:30:11111'));

  invalidateAdminChartsCache();
  invalidateClientChartsCache();
});

test('parsePositiveIntId rejects non-numeric, zero, negative, and decimal IDs with 400 VALIDATION_ERROR', () => {
  assert.equal(parsePositiveIntId('42'), 42);
  for (const bad of ['abc', '0', '-5', '1.5', '']) {
    assert.throws(
      () => parsePositiveIntId(bad, 'id'),
      (err) => err?.statusCode === 400 && err?.code === 'VALIDATION_ERROR'
    );
  }
});

test('errorHandler maps 23505 unique violation to structured 409 ALREADY_REGISTERED without raw SQL', () => {
  let status = null;
  let body = null;
  const res = {
    setHeader() {},
    getHeader() {
      return null;
    },
    status(code) {
      status = code;
      return this;
    },
    json(payload) {
      body = payload;
      return this;
    },
  };
  const err = { code: '23505', constraint: 'clients_client_code_key', message: 'duplicate key value violates unique constraint' };
  errorHandler(err, { requestId: 'req-1' }, res, () => {});
  assert.equal(status, 409);
  assert.equal(body?.error?.code, 'ALREADY_REGISTERED');
  assert.equal(body?.error?.field, 'slug');
  assert.equal(JSON.stringify(body).includes('violates unique constraint'), false);
});
