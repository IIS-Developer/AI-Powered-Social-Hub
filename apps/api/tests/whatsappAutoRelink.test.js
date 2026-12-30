import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pool } from '../src/config/db.js';
import { extractPhoneFromWaJid } from '../src/utils/phone.js';
import {
  handleOpenWhatsappConnection,
  whatsappProvider,
} from '../src/modules/whatsapp/whatsappProvider.adapter.js';

test('extractPhoneFromWaJid strips multi-device suffix and rejects @lid', () => {
  assert.equal(extractPhoneFromWaJid('919876543210:12@s.whatsapp.net'), '919876543210');
  assert.equal(extractPhoneFromWaJid('123456789012345@lid'), '');
});

test('handleOpenWhatsappConnection re-links offline account, moves auth dir, updates sessionRef, and deletes temp row', async () => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'wa-relink-test-'));
  const tempAuthDir = path.join(tmpRoot, 'client-5', 'acc-99');
  const existingAuthDir = path.join(tmpRoot, 'client-5', 'acc-12');
  await fs.mkdir(tempAuthDir, { recursive: true });
  await fs.mkdir(existingAuthDir, { recursive: true });
  await fs.writeFile(path.join(tempAuthDir, 'creds.json'), JSON.stringify({ me: { id: '919876543210:1@s.whatsapp.net' } }));
  await fs.writeFile(path.join(existingAuthDir, 'stale.json'), 'old');

  const queries = [];
  const origQuery = pool.query.bind(pool);
  const origConnect = pool.connect.bind(pool);

  const mockClient = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (/BEGIN|COMMIT|ROLLBACK/i.test(sql)) return { rows: [], rowCount: 0 };
      if (/FROM whatsapp_accounts[\s\S]*FOR UPDATE/i.test(sql)) {
        return {
          rows: [{ id: 12, label: 'Main Sales', phone_number: '919876543210', status: 'disconnected' }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {},
  };

  pool.connect = async () => mockClient;
  pool.query = async (sql, params) => {
    queries.push({ sql, params });
    if (/FROM messages/i.test(sql)) {
      return { rows: [{ msg_cnt: 0, camp_cnt: 0, del_cnt: 0 }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  };

  try {
    const runtime = {
      clientId: 5,
      accountId: 99,
      label: 'WhatsApp Account 2',
      method: 'qr',
      status: 'qr_ready',
      expectedPhoneNumber: null,
      initiatedByUserId: 1,
      initiatedByRole: 'client_admin',
    };
    const sessionRef = { accountId: 99, authDir: tempAuthDir, label: 'WhatsApp Account 2', relinked: false };
    const sock = { user: { id: '919876543210:14@s.whatsapp.net', name: 'Main' }, logout: async () => {}, end: async () => {} };

    const res = await handleOpenWhatsappConnection({
      sock,
      state: { creds: { me: sock.user } },
      runtime,
      sessionRef,
      clientId: 5,
      tempAccountId: 99,
      label: 'WhatsApp Account 2',
      resolveAuthDir: (_c, id) => path.join(tmpRoot, 'client-5', `acc-${id}`),
    });

    assert.equal(res.outcome, 'relinked');
    assert.equal(res.accountId, 12);
    assert.equal(sessionRef.accountId, 12);
    assert.equal(sessionRef.authDir, existingAuthDir);
    assert.equal(sessionRef.relinked, true);
    assert.equal(runtime.label, 'Main Sales');

    const movedExists = await fs.access(path.join(existingAuthDir, 'creds.json')).then(() => true).catch(() => false);
    const staleExists = await fs.access(path.join(existingAuthDir, 'stale.json')).then(() => true).catch(() => false);
    assert.equal(movedExists, true);
    assert.equal(staleExists, false);

    const deletedTemp = queries.some((q) => /DELETE FROM whatsapp_accounts/i.test(q.sql) && q.params?.[0] === 99);
    assert.equal(deletedTemp, true);

    const tempOutcome = await whatsappProvider.getTempOutcome(99);
    assert.equal(tempOutcome?.status, 'relinked');
    assert.equal(tempOutcome?.relinkedToAccountId, 12);
  } finally {
    pool.query = origQuery;
    pool.connect = origConnect;
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }
});

test('handleOpenWhatsappConnection rejects already_connected and unassigned client_staff cleanly', async () => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'wa-relink-guard-'));
  const origQuery = pool.query.bind(pool);
  const origConnect = pool.connect.bind(pool);

  let scenario = 'already_connected';
  const mockClient = {
    async query(sql) {
      if (/BEGIN|COMMIT|ROLLBACK/i.test(sql)) return { rows: [], rowCount: 0 };
      if (/FROM whatsapp_accounts[\s\S]*FOR UPDATE/i.test(sql)) {
        return {
          rows: [
            {
              id: 22,
              label: 'Active Desk',
              phone_number: '919811112222',
              status: scenario === 'already_connected' ? 'connected' : 'disconnected',
            },
          ],
          rowCount: 1,
        };
      }
      if (/FROM whatsapp_account_users/i.test(sql)) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {},
  };

  pool.connect = async () => mockClient;
  pool.query = async (sql) => {
    if (/FROM messages/i.test(sql)) return { rows: [{ msg_cnt: 0, camp_cnt: 0, del_cnt: 0 }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  };

  try {
    const sock = { user: { id: '919811112222:5@s.whatsapp.net' }, logout: async () => {}, end: async () => {} };
    const r1 = await handleOpenWhatsappConnection({
      sock,
      state: { creds: {} },
      runtime: { status: 'qr_ready', expectedPhoneNumber: null, initiatedByRole: 'client_admin', initiatedByUserId: 1 },
      sessionRef: { accountId: 101, authDir: path.join(tmpRoot, '101'), label: 'Temp', relinked: false },
      clientId: 7,
      tempAccountId: 101,
      label: 'Temp',
    });
    assert.equal(r1.outcome, 'already_connected');
    assert.equal((await whatsappProvider.getTempOutcome(101))?.code, 'PHONE_ALREADY_CONNECTED');

    scenario = 'not_assigned';
    const r2 = await handleOpenWhatsappConnection({
      sock,
      state: { creds: {} },
      runtime: { status: 'qr_ready', expectedPhoneNumber: null, initiatedByRole: 'client_staff', initiatedByUserId: 55 },
      sessionRef: { accountId: 102, authDir: path.join(tmpRoot, '102'), label: 'Temp', relinked: false },
      clientId: 7,
      tempAccountId: 102,
      label: 'Temp',
    });
    assert.equal(r2.outcome, 'not_assigned');
    assert.equal((await whatsappProvider.getTempOutcome(102))?.code, 'WHATSAPP_NOT_ASSIGNED');

    // Explicit reconnect mismatch preserved
    const r3 = await handleOpenWhatsappConnection({
      sock,
      state: { creds: {} },
      runtime: { status: 'qr_ready', expectedPhoneNumber: '919999999999' },
      sessionRef: { accountId: 22, authDir: path.join(tmpRoot, '22'), label: 'Active Desk', relinked: false },
      clientId: 7,
      tempAccountId: 22,
      label: 'Active Desk',
    });
    assert.equal(r3.outcome, 'mismatch');
  } finally {
    pool.query = origQuery;
    pool.connect = origConnect;
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }
});
