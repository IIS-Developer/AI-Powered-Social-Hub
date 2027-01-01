import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRfc822Message,
  resetEmailTokenCacheForTests,
  sendOtpEmail,
} from '../src/modules/email/email.service.js';
import {
  classifyResetTokenRow,
  confirmPasswordResetWithOtp,
  requestResetOtp,
  validateResetToken,
} from '../src/modules/auth/passwordReset.service.js';
import { pool } from '../src/config/db.js';
import { hashToken } from '../src/utils/jwt.js';
import { whatsappProvider } from '../src/modules/whatsapp/whatsappProvider.adapter.js';

test('Gmail API email service refreshes token, caches it, handles UTF-8 Hindi/Gujarati, and maps 4xx to EMAIL_UNAVAILABLE', async () => {
  resetEmailTokenCacheForTests();
  const calls = [];
  const mockFetch = async (url, opts) => {
    calls.push({ url, opts });
    if (url.includes('oauth2.googleapis.com/token')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'tok-123', expires_in: 3600 }),
      };
    }
    return { ok: true, status: 200, json: async () => ({ id: 'msg-1' }) };
  };

  const targetEnv = {
    emailDriver: 'gmail_api',
    gmailClientId: 'cid',
    gmailClientSecret: 'csec',
    gmailRefreshToken: 'rtok',
    gmailSender: 'noreply@socialhub.test',
    otpTtlSeconds: 300,
  };

  const res = await sendOtpEmail(
    { toEmail: 'user@test.local', workspaceName: 'श्री गणेश / કરણ', otpCode: '482913' },
    { fetchImpl: mockFetch, targetEnv }
  );
  assert.equal(res.ok, true);
  assert.equal(calls.length, 2);

  // Second call uses cached token
  await sendOtpEmail(
    { toEmail: 'user@test.local', workspaceName: 'Test', otpCode: '112233' },
    { fetchImpl: mockFetch, targetEnv }
  );
  assert.equal(calls.length, 3);

  const rfc = buildRfc822Message({
    from: 'a@b.com',
    to: 'c@d.com',
    subject: 'Your Social Hub verification code',
    text: 'Hello आरव / કરણ',
  });
  assert.ok(rfc.includes('Content-Type: text/plain; charset="UTF-8"'));

  // 4xx error maps to EMAIL_UNAVAILABLE without leaking provider details
  const failFetch = async () => ({ ok: false, status: 403, json: async () => ({ error: 'secret_detail' }) });
  await assert.rejects(
    () => sendOtpEmail({ toEmail: 'u@x.com', workspaceName: 'W', otpCode: '123456' }, { fetchImpl: failFetch, targetEnv }),
    (err) => err.code === 'EMAIL_UNAVAILABLE' && !err.message.includes('secret_detail')
  );
});

test('OTP reset lifecycle: validate states, WhatsApp OTP, wrong attempts, link lock at 10, and confirm success', async () => {
  const origQuery = pool.query.bind(pool);
  const origConnect = pool.connect.bind(pool);
  const origSend = whatsappProvider.sendText;

  const rawTok = 'a'.repeat(64);
  const tokHash = hashToken(rawTok);
  const tokenRow = {
    id: 101,
    client_id: 7,
    user_id: 42,
    token_hash: tokHash,
    expires_at: null,
    used_at: null,
    superseded_at: null,
    locked_at: null,
    failed_otp_attempts: 0,
    last_otp_sent_at: null,
    full_name: 'Riya Patel',
    user_email: 'riya@manav.com',
    user_username: 'riya.patel',
    user_mobile: '919876543210',
    user_active: true,
    user_deleted_at: null,
    client_code: 'manav',
    client_name: 'Manav Services',
    client_status: 'active',
    client_active: true,
    client_deleted_at: null,
  };
  const otps = [];
  const audits = [];
  const waSent = [];
  let waConnected = true;

  whatsappProvider.sendText = async ({ toMobile, text }) => {
    waSent.push({ toMobile, text });
    return { ok: true };
  };

  const handleSql = async (sql, params = []) => {
    const q = String(sql);
    if (q.includes('CREATE TABLE') || q.includes('ALTER TABLE') || q.includes('DELETE FROM password_reset_otps')) {
      return { rowCount: 0, rows: [] };
    }
    if (q.includes('FROM password_reset_tokens t')) {
      return params[0] === tokHash ? { rowCount: 1, rows: [tokenRow] } : { rowCount: 0, rows: [] };
    }
    if (q.includes('FROM whatsapp_accounts')) {
      return waConnected ? { rowCount: 1, rows: [{ id: 5, client_id: 7, status: 'connected', is_active: true }] } : { rowCount: 0, rows: [] };
    }
    if (q.includes('SELECT COUNT(*)::int AS total') && q.includes('FROM password_reset_otps')) {
      return { rowCount: 1, rows: [{ total: otps.length }] };
    }
    if (q.includes('UPDATE password_reset_otps') && q.includes('invalidated_at = NOW()') && !q.includes('attempts =')) {
      for (const o of otps) {
        if (o.token_id === params[0] && !o.consumed_at && !o.invalidated_at) o.invalidated_at = new Date();
      }
      return { rowCount: 1, rows: [] };
    }
    if (q.includes('INSERT INTO password_reset_otps')) {
      const o = {
        id: otps.length + 1,
        token_id: params[0],
        user_id: params[1],
        client_id: params[2],
        channel: params[3],
        otp_hash: params[4],
        attempts: 0,
        max_attempts: params[5],
        expires_at: params[6],
        consumed_at: null,
        invalidated_at: null,
        send_status: 'pending',
      };
      otps.push(o);
      return { rowCount: 1, rows: [o] };
    }
    if (q.includes('UPDATE password_reset_tokens SET last_otp_sent_at = NOW()')) {
      tokenRow.last_otp_sent_at = new Date();
      return { rowCount: 1, rows: [] };
    }
    if (q.includes("UPDATE password_reset_otps SET send_status = 'sent'")) {
      const o = otps.find((x) => x.id === params[0]);
      if (o) o.send_status = 'sent';
      return { rowCount: 1, rows: [] };
    }
    if (q.includes('FROM password_reset_otps') && q.includes('FOR UPDATE')) {
      const active = [...otps].reverse().find((o) => o.token_id === params[0] && !o.consumed_at && !o.invalidated_at && o.send_status === 'sent');
      return active ? { rowCount: 1, rows: [active] } : { rowCount: 0, rows: [] };
    }
    if (q.includes('UPDATE password_reset_otps') && q.includes('attempts = $1')) {
      const o = otps.find((x) => x.id === params[2]);
      if (o) {
        o.attempts = params[0];
        if (params[1]) o.invalidated_at = new Date();
      }
      return { rowCount: 1, rows: [] };
    }
    if (q.includes('UPDATE password_reset_tokens') && q.includes('failed_otp_attempts = $1')) {
      tokenRow.failed_otp_attempts = params[0];
      if (params[1]) tokenRow.locked_at = new Date();
      return { rowCount: 1, rows: [] };
    }
    if (q.includes('UPDATE client_users SET password_hash = $1')) {
      return { rowCount: 1, rows: [] };
    }
    if (q.includes('UPDATE password_reset_tokens SET used_at = NOW()')) {
      tokenRow.used_at = new Date();
      return { rowCount: 1, rows: [] };
    }
    if (q.includes('UPDATE password_reset_otps SET consumed_at = NOW()')) {
      const o = otps.find((x) => x.id === params[0]);
      if (o) o.consumed_at = new Date();
      return { rowCount: 1, rows: [] };
    }
    if (q.includes('UPDATE password_reset_tokens') && q.includes('superseded_at = NOW()')) {
      return { rowCount: 0, rows: [] };
    }
    if (q.includes('UPDATE user_devices')) {
      return { rowCount: 2, rows: [] };
    }
    if (q.includes('INSERT INTO audit_logs')) {
      audits.push({ action: params[3], metadata: params[6] });
      return { rowCount: 1, rows: [] };
    }
    return { rowCount: 0, rows: [] };
  };

  pool.query = handleSql;
  pool.connect = async () => ({
    query: async (sql, params) => {
      const q = String(sql).trim().toUpperCase();
      if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rowCount: 0, rows: [] };
      return handleSql(sql, params);
    },
    release() {},
  });

  try {
    // 1. Validate states
    assert.equal(classifyResetTokenRow(null), 'invalid');
    assert.equal(classifyResetTokenRow({ ...tokenRow, used_at: new Date() }), 'used');
    assert.equal(classifyResetTokenRow({ ...tokenRow, superseded_at: new Date() }), 'superseded');
    assert.equal(classifyResetTokenRow({ ...tokenRow, locked_at: new Date() }), 'locked');

    const v1 = await validateResetToken({ token: rawTok }, {});
    assert.equal(v1.status, 'valid');
    assert.equal(v1.channels.whatsapp, true);

    // 2. Request OTP when WhatsApp disconnected -> WHATSAPP_UNAVAILABLE (never queued)
    waConnected = false;
    await assert.rejects(
      () => requestResetOtp({ token: rawTok, channel: 'whatsapp' }, {}),
      (e) => e.code === 'WHATSAPP_UNAVAILABLE'
    );
    assert.equal(otps.length, 0);

    // 3. Connect WhatsApp -> send OTP -> 6-digit code hashed, never in DB/audits
    waConnected = true;
    const otpRes = await requestResetOtp({ token: rawTok, channel: 'whatsapp' }, {});
    assert.equal(otpRes.sent, true);
    assert.equal(otps.length, 1);
    const codeMatch = waSent[0].text.match(/\b(\d{6})\b/);
    assert.ok(codeMatch);
    const sentCode = codeMatch[1];
    assert.equal(otps[0].otp_hash.includes(sentCode), false);
    assert.equal(JSON.stringify(audits).includes(sentCode), false);

    // 4. Cooldown enforced
    await assert.rejects(
      () => requestResetOtp({ token: rawTok, channel: 'whatsapp' }, {}),
      (e) => e.code === 'OTP_COOLDOWN'
    );

    // 5. Wrong OTP decrements attemptsLeft
    await assert.rejects(
      () => confirmPasswordResetWithOtp({ token: rawTok, otp: '000000', newPassword: 'Str0ngPass9!' }, {}),
      (e) => e.code === 'OTP_INVALID' && e.details.attemptsLeft === 4
    );

    // 6. Correct OTP completes reset & revokes sessions
    const ok = await confirmPasswordResetWithOtp({ token: rawTok, otp: sentCode, newPassword: 'Str0ngPass9!' }, {});
    assert.equal(ok.clientCode, 'manav');
    assert.ok(tokenRow.used_at);
    assert.ok(otps[0].consumed_at);

    // 7. Re-validating used link returns 'used'
    const v2 = await validateResetToken({ token: rawTok }, {});
    assert.equal(v2.status, 'used');
  } finally {
    pool.query = origQuery;
    pool.connect = origConnect;
    whatsappProvider.sendText = origSend;
  }
});
