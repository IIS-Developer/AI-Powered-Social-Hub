import crypto from 'node:crypto';
import {
  ACTOR_TYPES,
  checkPasswordNotIdentical,
  normalizeUsername,
  passwordSchema,
} from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import { env } from '../../config/env.js';
import { getIo } from '../../config/socket.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { invalidateAuthContextUser } from '../../services/authContextCache.js';
import { ensureUsernameSchema } from '../../services/usernameSchema.service.js';
import { AppError } from '../../utils/appError.js';
import { hashToken } from '../../utils/jwt.js';
import { hashPassword } from '../../utils/password.js';
import { normalizeIndianMobile } from '../../utils/phone.js';
import { isEmailConfigured, sendOtpEmail, sendPasswordChangedEmail } from '../email/email.service.js';
import { whatsappProvider } from '../whatsapp/whatsappProvider.adapter.js';

const COOLDOWN_MS = 2 * 60 * 1000;
const NEUTRAL_FORGOT_MESSAGE =
  'If an account matches those details, your reset link will arrive on your registered WhatsApp number shortly (or as soon as your workspace admin connects WhatsApp).';

let resetSchemaPromise = null;

export async function ensurePasswordResetSchema() {
  await ensureUsernameSchema();
  if (!resetSchemaPromise) {
    resetSchemaPromise = (async () => {
      await query(`
        CREATE TABLE IF NOT EXISTS password_reset_tokens (
          id BIGSERIAL PRIMARY KEY,
          client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          user_id BIGINT NOT NULL REFERENCES client_users(id) ON DELETE CASCADE,
          token_hash VARCHAR(64) NOT NULL UNIQUE,
          phone_normalized VARCHAR(20) NOT NULL,
          expires_at TIMESTAMPTZ NULL,
          used_at TIMESTAMPTZ NULL,
          superseded_at TIMESTAMPTZ NULL,
          locked_at TIMESTAMPTZ NULL,
          requested_ip VARCHAR(64) NULL,
          pending_delivery BOOLEAN NOT NULL DEFAULT FALSE,
          pending_reset_url TEXT NULL,
          delivered_at TIMESTAMPTZ NULL,
          failed_otp_attempts INT NOT NULL DEFAULT 0,
          last_otp_sent_at TIMESTAMPTZ NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await query(`
        ALTER TABLE password_reset_tokens
          ALTER COLUMN expires_at DROP NOT NULL
      `).catch(() => {});
      await query(`
        ALTER TABLE password_reset_tokens
          ADD COLUMN IF NOT EXISTS pending_delivery BOOLEAN NOT NULL DEFAULT FALSE,
          ADD COLUMN IF NOT EXISTS pending_reset_url TEXT NULL,
          ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ NULL,
          ADD COLUMN IF NOT EXISTS superseded_at TIMESTAMPTZ NULL,
          ADD COLUMN IF NOT EXISTS locked_at TIMESTAMPTZ NULL,
          ADD COLUMN IF NOT EXISTS failed_otp_attempts INT NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS last_otp_sent_at TIMESTAMPTZ NULL
      `);
      await query(`
        CREATE TABLE IF NOT EXISTS password_reset_otps (
          id BIGSERIAL PRIMARY KEY,
          token_id BIGINT NOT NULL REFERENCES password_reset_tokens(id) ON DELETE CASCADE,
          user_id BIGINT NOT NULL REFERENCES client_users(id) ON DELETE CASCADE,
          client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          channel VARCHAR(20) NOT NULL,
          otp_hash VARCHAR(64) NOT NULL,
          attempts INT NOT NULL DEFAULT 0,
          max_attempts INT NOT NULL DEFAULT 5,
          expires_at TIMESTAMPTZ NOT NULL,
          consumed_at TIMESTAMPTZ NULL,
          invalidated_at TIMESTAMPTZ NULL,
          send_status VARCHAR(24) NOT NULL DEFAULT 'pending',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
    })().catch((err) => {
      resetSchemaPromise = null;
      throw err;
    });
  }
  return resetSchemaPromise;
}

function buildAuditMeta(req, extra = {}) {
  const rawIp = req?.ip || req?.socket?.remoteAddress || null;
  const ipHash = rawIp ? crypto.createHash('sha256').update(String(rawIp)).digest('hex').slice(0, 16) : null;
  const browser = req?.headers?.['user-agent'] ? String(req.headers['user-agent']).slice(0, 120) : null;
  return {
    ...(ipHash ? { ipHash } : {}),
    ...(browser ? { browser } : {}),
    ...extra,
  };
}

export function hashOtp({ tokenId, userId, channel, otpCode }) {
  return crypto
    .createHmac('sha256', env.jwtAccessSecret)
    .update(`${tokenId}:${userId}:${channel}:${otpCode}`)
    .digest('hex');
}

function timingSafeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

export function classifyResetTokenRow(row) {
  if (!row) return 'invalid';
  if (row.used_at) return 'used';
  if (row.superseded_at) return 'superseded';
  if (row.locked_at || Number(row.failed_otp_attempts || 0) >= env.linkMaxFailedOtpAttempts) return 'locked';
  if (row.expires_at && new Date(row.expires_at) <= new Date()) return 'invalid';
  if (!row.user_active || row.user_deleted_at || !row.client_active || row.client_deleted_at || row.client_status !== 'active') {
    return 'inactive';
  }
  return 'valid';
}

function throwForTokenStatus(status) {
  switch (status) {
    case 'used':
      throw new AppError('This link has already been used to change the password.', {
        statusCode: 409,
        code: 'LINK_USED',
      });
    case 'superseded':
      throw new AppError('A newer reset link was sent. Please use the latest link.', {
        statusCode: 409,
        code: 'LINK_SUPERSEDED',
      });
    case 'locked':
      throw new AppError('Too many incorrect codes. This link is no longer valid. Request a new one.', {
        statusCode: 403,
        code: 'LINK_LOCKED',
      });
    case 'inactive':
      throw new AppError('This account is no longer active. Contact your workspace admin.', {
        statusCode: 403,
        code: 'ACCOUNT_INACTIVE',
      });
    default:
      throw new AppError('This link is not valid.', {
        statusCode: 404,
        code: 'LINK_INVALID',
      });
  }
}

export async function supersedeUserResetTokens(userId, tx = null) {
  const exec = tx ? tx.query.bind(tx) : query;
  const res = await exec(
    `UPDATE password_reset_tokens
     SET superseded_at = NOW(),
         pending_delivery = FALSE,
         pending_reset_url = NULL
     WHERE user_id = $1
       AND used_at IS NULL
       AND superseded_at IS NULL
       AND locked_at IS NULL
     RETURNING id`,
    [userId]
  ).catch(() => ({ rowCount: 0 }));
  return res.rowCount || 0;
}

function resolveResetOrigin(req, clientCode) {
  const origin = String(req?.headers?.origin || '').trim();
  if (origin && /^https?:\/\//i.test(origin)) {
    return origin.replace(/\/+$/, '');
  }
  const baseDomain = String(process.env.APP_BASE_DOMAIN || '').trim();
  if (baseDomain && clientCode) {
    return `https://${clientCode}.${baseDomain}`;
  }
  const fallback = Array.isArray(env.corsOrigins) && env.corsOrigins[0] ? env.corsOrigins[0] : 'http://localhost:3000';
  return String(fallback).replace(/\/+$/, '');
}

async function fetchTokenContextByHash(tokenHash, db = null) {
  const exec = db ? db.query.bind(db) : query;
  const res = await exec(
    `SELECT t.id, t.client_id, t.user_id, t.expires_at, t.used_at, t.superseded_at, t.locked_at,
            t.failed_otp_attempts, t.last_otp_sent_at,
            u.full_name, u.email AS user_email, u.username AS user_username, u.mobile AS user_mobile,
            u.is_active AS user_active, u.deleted_at AS user_deleted_at,
            c.client_code, c.name AS client_name, c.status AS client_status,
            c.is_active AS client_active, c.deleted_at AS client_deleted_at
     FROM password_reset_tokens t
     JOIN client_users u ON u.id = t.user_id AND u.client_id = t.client_id
     JOIN clients c ON c.id = t.client_id
     WHERE t.token_hash = $1
     LIMIT 1`,
    [tokenHash]
  );
  return res.rows[0] || null;
}

async function fetchConnectedSender(clientId) {
  const senderRes = await query(
    `SELECT *
     FROM whatsapp_accounts
     WHERE client_id = $1 AND is_active = TRUE AND status = 'connected'
     ORDER BY id ASC
     LIMIT 1`,
    [clientId]
  );
  return senderRes.rows[0] || null;
}

export async function requestPasswordReset({ email, username, clientCode }, req) {
  await ensurePasswordResetSchema();

  const normalizedEmail = String(email || '').trim().toLowerCase();
  const normalizedUsername = normalizeUsername(username);
  const normalizedCode = clientCode ? String(clientCode).trim().toLowerCase() : '';

  const userRes = normalizedCode
    ? await query(
        `SELECT u.id, u.client_id, u.full_name, u.email, u.username, u.mobile, u.is_active, u.deleted_at,
                c.client_code, c.name AS client_name, c.status AS client_status,
                c.is_active AS client_is_active, c.deleted_at AS client_deleted_at
         FROM client_users u
         JOIN clients c ON c.id = u.client_id
         WHERE LOWER(c.client_code) = $1
           AND LOWER(u.email) = $2
           AND LOWER(u.username) = $3
           AND u.deleted_at IS NULL
           AND c.deleted_at IS NULL
         LIMIT 1`,
        [normalizedCode, normalizedEmail, normalizedUsername]
      )
    : await query(
        `SELECT u.id, u.client_id, u.full_name, u.email, u.username, u.mobile, u.is_active, u.deleted_at,
                c.client_code, c.name AS client_name, c.status AS client_status,
                c.is_active AS client_is_active, c.deleted_at AS client_deleted_at
         FROM client_users u
         JOIN clients c ON c.id = u.client_id
         WHERE LOWER(u.email) = $1
           AND LOWER(u.username) = $2
           AND u.deleted_at IS NULL
           AND c.deleted_at IS NULL
         LIMIT 1`,
        [normalizedEmail, normalizedUsername]
      );

  const user = userRes.rows[0];
  if (!user || !user.is_active || !user.client_is_active || user.client_status !== 'active') {
    return {
      accepted: true,
      message: NEUTRAL_FORGOT_MESSAGE,
    };
  }

  const normalizedPhone = normalizeIndianMobile(user.mobile);
  if (!normalizedPhone) {
    return {
      accepted: true,
      message: NEUTRAL_FORGOT_MESSAGE,
    };
  }

  // Per-user cooldown (never per phone, so shared numbers cannot block another user)
  const recentRes = await query(
    `SELECT id, created_at
     FROM password_reset_tokens
     WHERE user_id = $1
       AND created_at > $2
     ORDER BY created_at DESC
     LIMIT 1`,
    [user.id, new Date(Date.now() - COOLDOWN_MS)]
  );
  if (recentRes.rowCount > 0) {
    return {
      accepted: true,
      message: NEUTRAL_FORGOT_MESSAGE,
    };
  }

  await recordAuditLog({
    clientId: user.client_id,
    actorType: ACTOR_TYPES.CLIENT_USER,
    actorId: user.id,
    action: 'PASSWORD_RESET_REQUESTED',
    entityType: 'client_user',
    entityId: user.id,
    metadata: buildAuditMeta(req, { method: 'forgot_password_email_username' }),
    req,
  });

  const senderAccount = await fetchConnectedSender(user.client_id);
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expiresAt =
    env.resetLinkMaxAgeDays > 0
      ? new Date(Date.now() + env.resetLinkMaxAgeDays * 86_400_000)
      : null;

  const origin = resolveResetOrigin(req, user.client_code);
  const shopQuery = normalizedCode ? `?shop=${encodeURIComponent(user.client_code)}` : '';
  const resetUrl = `${origin}/reset-password${shopQuery}#token=${encodeURIComponent(rawToken)}`;

  const text = [
    `Hello ${user.full_name || 'there'},`,
    `Use this one-time link to reset your ${user.client_name} password (verified with a 6-digit code):`,
    resetUrl,
    `If you did not request this, you can safely ignore this message.`,
  ].join('\n\n');

  const { tokenRowId, supersededCount } = await withTransaction(async (tx) => {
    const supCount = await supersedeUserResetTokens(user.id, tx);
    const ins = await tx.query(
      `INSERT INTO password_reset_tokens
         (client_id, user_id, token_hash, phone_normalized, expires_at, requested_ip, pending_delivery, pending_reset_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        user.client_id,
        user.id,
        tokenHash,
        normalizedPhone,
        expiresAt,
        req?.ip || null,
        !senderAccount,
        senderAccount ? null : resetUrl,
      ]
    );
    return { tokenRowId: ins.rows[0]?.id, supersededCount: supCount };
  });

  if (supersededCount > 0) {
    await recordAuditLog({
      clientId: user.client_id,
      actorType: ACTOR_TYPES.CLIENT_USER,
      actorId: user.id,
      action: 'RESET_LINK_SUPERSEDED',
      entityType: 'client_user',
      entityId: user.id,
      metadata: buildAuditMeta(req, { supersededCount }),
      req,
    });
  }

  if (!senderAccount) {
    await recordAuditLog({
      clientId: user.client_id,
      actorType: ACTOR_TYPES.CLIENT_USER,
      actorId: user.id,
      action: 'RESET_LINK_QUEUED',
      entityType: 'password_reset_token',
      entityId: tokenRowId || null,
      metadata: buildAuditMeta(req, { reason: 'whatsapp_disconnected' }),
      req,
    });
    return {
      accepted: true,
      message: NEUTRAL_FORGOT_MESSAGE,
    };
  }

  let sendResult;
  try {
    sendResult = await whatsappProvider.sendText({ account: senderAccount, toMobile: normalizedPhone, text });
  } catch (err) {
    sendResult = { ok: false, errorCode: 'SEND_FAILED', error: err?.message || 'WhatsApp send failed' };
  }

  if (!sendResult?.ok) {
    if (tokenRowId) {
      await query(
        `UPDATE password_reset_tokens
         SET pending_delivery = TRUE, pending_reset_url = $1
         WHERE id = $2`,
        [resetUrl, tokenRowId]
      ).catch(() => {});
    }
    await recordAuditLog({
      clientId: user.client_id,
      actorType: ACTOR_TYPES.CLIENT_USER,
      actorId: user.id,
      action: 'RESET_LINK_DELIVERY_FAILED',
      entityType: 'password_reset_token',
      entityId: tokenRowId || null,
      metadata: buildAuditMeta(req, { reasonCode: sendResult?.errorCode || 'SEND_FAILED' }),
      req,
    });
    return {
      accepted: true,
      message: NEUTRAL_FORGOT_MESSAGE,
    };
  }

  if (tokenRowId) {
    await query(`UPDATE password_reset_tokens SET delivered_at = NOW() WHERE id = $1`, [tokenRowId]).catch(() => {});
  }

  await recordAuditLog({
    clientId: user.client_id,
    actorType: ACTOR_TYPES.CLIENT_USER,
    actorId: user.id,
    action: 'RESET_LINK_DELIVERED',
    entityType: 'password_reset_token',
    entityId: tokenRowId || null,
    metadata: buildAuditMeta(req, { channel: 'whatsapp' }),
    req,
  });

  return {
    accepted: true,
    message: NEUTRAL_FORGOT_MESSAGE,
  };
}

export async function validateResetToken({ token }, req) {
  await ensurePasswordResetSchema();

  const tokenHash = hashToken(String(token || '').trim());
  const row = await fetchTokenContextByHash(tokenHash);
  const status = classifyResetTokenRow(row);

  let whatsapp = false;
  let email = false;
  if (status === 'valid' && row) {
    const sender = await fetchConnectedSender(row.client_id);
    whatsapp = Boolean(sender && normalizeIndianMobile(row.user_mobile));
    email = Boolean(isEmailConfigured() && row.user_email);
  }

  if (row) {
    await recordAuditLog({
      clientId: Number(row.client_id),
      actorType: ACTOR_TYPES.CLIENT_USER,
      actorId: Number(row.user_id),
      action: 'RESET_LINK_VIEWED',
      entityType: 'password_reset_token',
      entityId: Number(row.id),
      metadata: buildAuditMeta(req, { state: status }),
      req,
    });
  }

  return {
    status,
    channels: { whatsapp, email },
  };
}

export async function requestResetOtp({ token, channel }, req, deps = {}) {
  await ensurePasswordResetSchema();

  const tokenHash = hashToken(String(token || '').trim());
  const row = await fetchTokenContextByHash(tokenHash);
  const status = classifyResetTokenRow(row);
  if (status !== 'valid') {
    throwForTokenStatus(status);
  }

  // Cooldown check
  if (row.last_otp_sent_at) {
    const elapsedMs = Date.now() - new Date(row.last_otp_sent_at).getTime();
    const cooldownMs = env.otpResendCooldownSeconds * 1000;
    if (elapsedMs < cooldownMs) {
      const retryAfterSeconds = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000));
      throw new AppError(`Please wait ${retryAfterSeconds}s before requesting a new code.`, {
        statusCode: 429,
        code: 'OTP_COOLDOWN',
        details: { retryAfterSeconds },
      });
    }
  }

  // Hourly limit per link
  const hourRes = await query(
    `SELECT COUNT(*)::int AS total
     FROM password_reset_otps
     WHERE token_id = $1
       AND created_at > NOW() - INTERVAL '1 hour'`,
    [row.id]
  );
  if (Number(hourRes.rows[0]?.total || 0) >= env.otpHourlyLimitPerLink) {
    throw new AppError('Too many verification codes requested for this link. Please try again later or request a new link.', {
      statusCode: 429,
      code: 'OTP_LIMIT_REACHED',
    });
  }

  await recordAuditLog({
    clientId: Number(row.client_id),
    actorType: ACTOR_TYPES.CLIENT_USER,
    actorId: Number(row.user_id),
    action: 'RESET_OTP_REQUESTED',
    entityType: 'password_reset_token',
    entityId: Number(row.id),
    metadata: buildAuditMeta(req, { channel }),
    req,
  });

  // Check channel availability before creating OTP (never queue OTPs)
  let senderAccount = null;
  let normalizedPhone = '';
  if (channel === 'whatsapp') {
    senderAccount = await fetchConnectedSender(row.client_id);
    normalizedPhone = normalizeIndianMobile(row.user_mobile);
    if (!senderAccount || !normalizedPhone) {
      await recordAuditLog({
        clientId: Number(row.client_id),
        actorType: ACTOR_TYPES.CLIENT_USER,
        actorId: Number(row.user_id),
        action: 'RESET_OTP_SEND_FAILED',
        entityType: 'password_reset_token',
        entityId: Number(row.id),
        metadata: buildAuditMeta(req, { channel: 'whatsapp', reasonCode: 'WHATSAPP_UNAVAILABLE' }),
        req,
      });
      throw new AppError('WhatsApp is not connected for your workspace right now. Get the code by email instead.', {
        statusCode: 503,
        code: 'WHATSAPP_UNAVAILABLE',
      });
    }
  } else if (channel === 'email') {
    if (!isEmailConfigured(deps.targetEnv) || !row.user_email) {
      await recordAuditLog({
        clientId: Number(row.client_id),
        actorType: ACTOR_TYPES.CLIENT_USER,
        actorId: Number(row.user_id),
        action: 'RESET_OTP_SEND_FAILED',
        entityType: 'password_reset_token',
        entityId: Number(row.id),
        metadata: buildAuditMeta(req, { channel: 'email', reasonCode: 'EMAIL_UNAVAILABLE' }),
        req,
      });
      throw new AppError('Email verification is not available right now.', {
        statusCode: 503,
        code: 'EMAIL_UNAVAILABLE',
      });
    }
  }

  // Opportunistic cleanup of consumed/expired OTPs older than 7 days
  await query(
    `DELETE FROM password_reset_otps
     WHERE (consumed_at IS NOT NULL OR expires_at < NOW())
       AND created_at < NOW() - INTERVAL '7 days'`
  ).catch(() => {});

  const otpCode = String(crypto.randomInt(100000, 1000000));
  const otpHash = hashOtp({
    tokenId: row.id,
    userId: row.user_id,
    channel,
    otpCode,
  });
  const expiresAt = new Date(Date.now() + env.otpTtlSeconds * 1000);

  const otpRowId = await withTransaction(async (tx) => {
    await tx.query(
      `UPDATE password_reset_otps
       SET invalidated_at = NOW()
       WHERE token_id = $1 AND consumed_at IS NULL AND invalidated_at IS NULL`,
      [row.id]
    );
    const ins = await tx.query(
      `INSERT INTO password_reset_otps
         (token_id, user_id, client_id, channel, otp_hash, max_attempts, expires_at, send_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')
       RETURNING id`,
      [row.id, row.user_id, row.client_id, channel, otpHash, env.otpMaxAttempts, expiresAt]
    );
    await tx.query(
      `UPDATE password_reset_tokens SET last_otp_sent_at = NOW() WHERE id = $1`,
      [row.id]
    );
    return ins.rows[0]?.id;
  });

  if (channel === 'whatsapp') {
    const ttlMin = Math.max(1, Math.round(env.otpTtlSeconds / 60));
    const msg = [
      `Your ${row.client_name} verification code is: ${otpCode}`,
      `This code is valid for ${ttlMin} minutes. Do not share it with anyone.`,
      'If you did not request this, ignore this message.',
    ].join('\n\n');
    let sendRes;
    try {
      sendRes = await whatsappProvider.sendText({ account: senderAccount, toMobile: normalizedPhone, text: msg });
    } catch {
      sendRes = { ok: false, errorCode: 'WHATSAPP_UNAVAILABLE' };
    }
    if (!sendRes?.ok) {
      await query(`UPDATE password_reset_otps SET send_status = 'failed', invalidated_at = NOW() WHERE id = $1`, [otpRowId]).catch(() => {});
      await recordAuditLog({
        clientId: Number(row.client_id),
        actorType: ACTOR_TYPES.CLIENT_USER,
        actorId: Number(row.user_id),
        action: 'RESET_OTP_SEND_FAILED',
        entityType: 'password_reset_token',
        entityId: Number(row.id),
        metadata: buildAuditMeta(req, { channel: 'whatsapp', reasonCode: sendRes?.errorCode || 'WHATSAPP_UNAVAILABLE' }),
        req,
      });
      throw new AppError('WhatsApp is not connected for your workspace right now. Get the code by email instead.', {
        statusCode: 503,
        code: 'WHATSAPP_UNAVAILABLE',
      });
    }
  } else {
    try {
      await sendOtpEmail(
        {
          toEmail: row.user_email,
          workspaceName: row.client_name,
          otpCode,
        },
        deps
      );
    } catch (err) {
      await query(`UPDATE password_reset_otps SET send_status = 'failed', invalidated_at = NOW() WHERE id = $1`, [otpRowId]).catch(() => {});
      await recordAuditLog({
        clientId: Number(row.client_id),
        actorType: ACTOR_TYPES.CLIENT_USER,
        actorId: Number(row.user_id),
        action: 'RESET_OTP_SEND_FAILED',
        entityType: 'password_reset_token',
        entityId: Number(row.id),
        metadata: buildAuditMeta(req, { channel: 'email', reasonCode: err?.code || 'EMAIL_UNAVAILABLE' }),
        req,
      });
      throw err;
    }
  }

  await query(`UPDATE password_reset_otps SET send_status = 'sent' WHERE id = $1`, [otpRowId]).catch(() => {});
  await recordAuditLog({
    clientId: Number(row.client_id),
    actorType: ACTOR_TYPES.CLIENT_USER,
    actorId: Number(row.user_id),
    action: 'RESET_OTP_SENT',
    entityType: 'password_reset_token',
    entityId: Number(row.id),
    metadata: buildAuditMeta(req, { channel }),
    req,
  });

  return {
    sent: true,
    channel,
    cooldownSeconds: env.otpResendCooldownSeconds,
    expiresInSeconds: env.otpTtlSeconds,
  };
}

export async function confirmPasswordResetWithOtp({ token, otp, newPassword }, req, deps = {}) {
  await ensurePasswordResetSchema();

  const pwCheck = passwordSchema.safeParse(newPassword);
  if (!pwCheck.success) {
    throw new AppError(pwCheck.error.issues[0]?.message || 'Password does not meet security requirements.', {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      field: 'newPassword',
    });
  }

  const tokenHash = hashToken(String(token || '').trim());
  const passwordHash = await hashPassword(newPassword);

  const outcome = await withTransaction(async (tx) => {
    const tokRes = await tx.query(
      `SELECT t.id, t.client_id, t.user_id, t.expires_at, t.used_at, t.superseded_at, t.locked_at,
              t.failed_otp_attempts,
              u.email AS user_email, u.username AS user_username, u.mobile AS user_mobile,
              u.is_active AS user_active, u.deleted_at AS user_deleted_at,
              c.client_code, c.name AS client_name, c.status AS client_status,
              c.is_active AS client_active, c.deleted_at AS client_deleted_at
       FROM password_reset_tokens t
       JOIN client_users u ON u.id = t.user_id AND u.client_id = t.client_id
       JOIN clients c ON c.id = t.client_id
       WHERE t.token_hash = $1
       FOR UPDATE`,
      [tokenHash]
    );
    const row = tokRes.rows[0];
    const status = classifyResetTokenRow(row);
    if (status !== 'valid') {
      return { ok: false, status };
    }

    const identityErr = checkPasswordNotIdentical(newPassword, {
      email: row.user_email,
      username: row.user_username,
    });
    if (identityErr) {
      return { ok: false, status: 'password_identity', message: identityErr };
    }

    const otpRes = await tx.query(
      `SELECT id, channel, otp_hash, attempts, max_attempts, expires_at
       FROM password_reset_otps
       WHERE token_id = $1
         AND consumed_at IS NULL
         AND invalidated_at IS NULL
         AND send_status = 'sent'
       ORDER BY created_at DESC
       LIMIT 1
       FOR UPDATE`,
      [row.id]
    );
    const otpRow = otpRes.rows[0];
    if (!otpRow || new Date(otpRow.expires_at) <= new Date()) {
      return {
        ok: false,
        status: 'otp_expired',
        clientId: Number(row.client_id),
        userId: Number(row.user_id),
        tokenId: Number(row.id),
      };
    }

    const candidateHash = hashOtp({
      tokenId: row.id,
      userId: row.user_id,
      channel: otpRow.channel,
      otpCode: String(otp || '').trim(),
    });

    if (!timingSafeHexEqual(candidateHash, otpRow.otp_hash)) {
      const nextOtpAttempts = Number(otpRow.attempts || 0) + 1;
      const nextLinkFailed = Number(row.failed_otp_attempts || 0) + 1;
      const linkLocked = nextLinkFailed >= env.linkMaxFailedOtpAttempts;
      const otpLocked = nextOtpAttempts >= Number(otpRow.max_attempts || env.otpMaxAttempts);

      await tx.query(
        `UPDATE password_reset_otps
         SET attempts = $1,
             invalidated_at = CASE WHEN $2 THEN NOW() ELSE invalidated_at END
         WHERE id = $3`,
        [nextOtpAttempts, otpLocked || linkLocked, otpRow.id]
      );
      await tx.query(
        `UPDATE password_reset_tokens
         SET failed_otp_attempts = $1,
             locked_at = CASE WHEN $2 THEN NOW() ELSE locked_at END
         WHERE id = $3`,
        [nextLinkFailed, linkLocked, row.id]
      );

      return {
        ok: false,
        status: linkLocked ? 'locked' : otpLocked ? 'otp_locked' : 'otp_invalid',
        attemptsLeft: Math.max(0, Number(otpRow.max_attempts || env.otpMaxAttempts) - nextOtpAttempts),
        attemptCount: nextOtpAttempts,
        clientId: Number(row.client_id),
        userId: Number(row.user_id),
        tokenId: Number(row.id),
      };
    }

    await tx.query(
      `UPDATE client_users SET password_hash = $1, updated_at = NOW() WHERE id = $2 AND client_id = $3`,
      [passwordHash, row.user_id, row.client_id]
    );
    await tx.query(`UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1`, [row.id]);
    await tx.query(`UPDATE password_reset_otps SET consumed_at = NOW() WHERE id = $1`, [otpRow.id]);
    await supersedeUserResetTokens(row.user_id, tx);

    const revRes = await tx.query(
      `UPDATE user_devices
       SET is_active = FALSE, revoked_at = NOW(), refresh_token_hash = NULL
       WHERE actor_type = $1 AND actor_id = $2 AND is_active = TRUE AND revoked_at IS NULL`,
      [ACTOR_TYPES.CLIENT_USER, row.user_id]
    );

    return {
      ok: true,
      clientId: Number(row.client_id),
      userId: Number(row.user_id),
      tokenId: Number(row.id),
      clientCode: row.client_code,
      clientName: row.client_name,
      channel: otpRow.channel,
      userEmail: row.user_email,
      userMobile: row.user_mobile,
      sessionsRevoked: revRes.rowCount || 0,
    };
  });

  if (!outcome.ok) {
    if (outcome.status === 'password_identity') {
      throw new AppError(outcome.message, { statusCode: 400, code: 'VALIDATION_ERROR', field: 'newPassword' });
    }
    if (outcome.status === 'otp_expired') {
      throw new AppError('This code has expired. Request a new code.', { statusCode: 400, code: 'OTP_EXPIRED' });
    }
    if (outcome.status === 'otp_invalid' || outcome.status === 'otp_locked' || (outcome.status === 'locked' && outcome.attemptCount)) {
      await recordAuditLog({
        clientId: outcome.clientId,
        actorType: ACTOR_TYPES.CLIENT_USER,
        actorId: outcome.userId,
        action: 'RESET_OTP_FAILED',
        entityType: 'password_reset_token',
        entityId: outcome.tokenId,
        metadata: buildAuditMeta(req, { attemptCount: outcome.attemptCount }),
        req,
      });
      if (outcome.status === 'locked') {
        await recordAuditLog({
          clientId: outcome.clientId,
          actorType: ACTOR_TYPES.CLIENT_USER,
          actorId: outcome.userId,
          action: 'RESET_LINK_LOCKED',
          entityType: 'password_reset_token',
          entityId: outcome.tokenId,
          metadata: buildAuditMeta(req, { reason: 'max_failed_otp_attempts' }),
          req,
        });
        throwForTokenStatus('locked');
      }
      if (outcome.status === 'otp_locked') {
        await recordAuditLog({
          clientId: outcome.clientId,
          actorType: ACTOR_TYPES.CLIENT_USER,
          actorId: outcome.userId,
          action: 'RESET_OTP_LOCKED',
          entityType: 'password_reset_token',
          entityId: outcome.tokenId,
          metadata: buildAuditMeta(req, { reason: 'max_otp_attempts' }),
          req,
        });
        throw new AppError('Too many incorrect codes. Request a new code.', {
          statusCode: 400,
          code: 'OTP_LOCKED',
        });
      }
      throw new AppError(`Incorrect code. ${outcome.attemptsLeft} ${outcome.attemptsLeft === 1 ? 'attempt' : 'attempts'} left.`, {
        statusCode: 400,
        code: 'OTP_INVALID',
        details: { attemptsLeft: outcome.attemptsLeft },
      });
    }
    throwForTokenStatus(outcome.status);
  }

  invalidateAuthContextUser(outcome.userId, ACTOR_TYPES.CLIENT_USER);
  getIo()?.to(`user:${ACTOR_TYPES.CLIENT_USER}:${outcome.userId}`)?.emit('session:replaced', {
    reason: 'password_reset',
  });

  await recordAuditLog({
    clientId: outcome.clientId,
    actorType: ACTOR_TYPES.CLIENT_USER,
    actorId: outcome.userId,
    action: 'PASSWORD_RESET_COMPLETED',
    entityType: 'client_user',
    entityId: outcome.userId,
    metadata: buildAuditMeta(req, { sessionsRevoked: outcome.sessionsRevoked, channel: outcome.channel }),
    req,
  });
  await recordAuditLog({
    clientId: outcome.clientId,
    actorType: ACTOR_TYPES.CLIENT_USER,
    actorId: outcome.userId,
    action: 'PASSWORD_CHANGED',
    entityType: 'client_user',
    entityId: outcome.userId,
    metadata: buildAuditMeta(req, { method: 'forgot_password_otp', channel: outcome.channel }),
    req,
  });

  // Best-effort post-reset notification via the OTP delivery channel
  try {
    if (outcome.channel === 'email' && isEmailConfigured(deps.targetEnv) && outcome.userEmail) {
      await sendPasswordChangedEmail({ toEmail: outcome.userEmail, workspaceName: outcome.clientName }, deps);
    } else if (outcome.channel === 'whatsapp') {
      const sender = await fetchConnectedSender(outcome.clientId);
      const mob = normalizeIndianMobile(outcome.userMobile);
      if (sender && mob) {
        await whatsappProvider.sendText({
          account: sender,
          toMobile: mob,
          text: 'Your password was changed. If this was not you, contact your workspace admin.',
        });
      }
    }
  } catch (notifyErr) {
    console.warn('[PasswordReset] Post-reset notification skipped:', notifyErr?.message || notifyErr);
  }

  return {
    clientCode: outcome.clientCode,
  };
}

export async function flushPendingPasswordResetsForClient(clientId, accountOverride = null) {
  if (!clientId) return { sent: 0, expired: 0 };
  await ensurePasswordResetSchema();

  // Discard any pending deliveries that were superseded, used, locked, or exceeded optional max age
  const discardedRes = await query(
    `UPDATE password_reset_tokens
     SET pending_delivery = FALSE, pending_reset_url = NULL
     WHERE client_id = $1
       AND pending_delivery = TRUE
       AND (
         used_at IS NOT NULL
         OR superseded_at IS NOT NULL
         OR locked_at IS NOT NULL
         OR (expires_at IS NOT NULL AND expires_at <= NOW())
       )`,
    [clientId]
  );

  // Deliver only the newest valid pending link per user
  const pendingRes = await query(
    `SELECT DISTINCT ON (t.user_id)
            t.id, t.user_id, t.phone_normalized, t.pending_reset_url,
            u.full_name, c.name AS client_name
     FROM password_reset_tokens t
     JOIN client_users u ON u.id = t.user_id AND u.client_id = t.client_id
     JOIN clients c ON c.id = t.client_id
     WHERE t.client_id = $1
       AND t.pending_delivery = TRUE
       AND t.used_at IS NULL
       AND t.superseded_at IS NULL
       AND t.locked_at IS NULL
       AND (t.expires_at IS NULL OR t.expires_at > NOW())
       AND t.pending_reset_url IS NOT NULL
       AND u.is_active = TRUE
       AND u.deleted_at IS NULL
     ORDER BY t.user_id, t.created_at DESC`,
    [clientId]
  );

  if (pendingRes.rowCount === 0) {
    return { sent: 0, expired: discardedRes.rowCount || 0 };
  }

  let senderAccount = accountOverride;
  if (!senderAccount) {
    senderAccount = await fetchConnectedSender(clientId);
  }
  if (!senderAccount) {
    return { sent: 0, expired: discardedRes.rowCount || 0 };
  }

  let sentCount = 0;
  for (const row of pendingRes.rows) {
    const text = [
      `Hello ${row.full_name || 'there'},`,
      `Use this one-time link to reset your ${row.client_name} password (verified with a 6-digit code):`,
      row.pending_reset_url,
      `If you did not request this, you can safely ignore this message.`,
    ].join('\n\n');

    try {
      const sendRes = await whatsappProvider.sendText({
        account: senderAccount,
        toMobile: row.phone_normalized,
        text,
      });
      if (sendRes?.ok) {
        sentCount += 1;
        await query(
          `UPDATE password_reset_tokens
           SET pending_delivery = FALSE, pending_reset_url = NULL, delivered_at = NOW()
           WHERE id = $1`,
          [row.id]
        );
        await recordAuditLog({
          clientId,
          actorType: ACTOR_TYPES.CLIENT_USER,
          actorId: row.user_id,
          action: 'RESET_LINK_DELIVERED',
          entityType: 'password_reset_token',
          entityId: row.id,
          metadata: { channel: 'whatsapp', flushedOnConnect: true },
        });
      } else {
        await recordAuditLog({
          clientId,
          actorType: ACTOR_TYPES.CLIENT_USER,
          actorId: row.user_id,
          action: 'RESET_LINK_DELIVERY_FAILED',
          entityType: 'password_reset_token',
          entityId: row.id,
          metadata: { reasonCode: sendRes?.errorCode || 'FLUSH_SEND_FAILED' },
        });
      }
    } catch (err) {
      console.error('[PasswordReset Flush Warning]', err?.message || err);
    }
  }

  return { sent: sentCount, expired: discardedRes.rowCount || 0 };
}

export async function completePasswordReset({ token, newPassword }, req) {
  if (env.resetOtpRequired) {
    throw new AppError(
      'OTP verification is required to reset your password. Please use the new reset flow.',
      {
        statusCode: 400,
        code: 'OTP_REQUIRED',
      }
    );
  }
  await ensurePasswordResetSchema();

  const tokenHash = hashToken(String(token || '').trim());
  const passwordHash = await hashPassword(newPassword);

  const result = await withTransaction(async (tx) => {
    const row = await fetchTokenContextByHash(tokenHash, tx);
    const status = classifyResetTokenRow(row);
    if (status !== 'valid') {
      throwForTokenStatus(status);
    }

    await tx.query(
      `UPDATE client_users SET password_hash = $1, updated_at = NOW() WHERE id = $2 AND client_id = $3`,
      [passwordHash, row.user_id, row.client_id]
    );
    await tx.query(`UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1`, [row.id]);
    await tx.query(
      `UPDATE user_devices
       SET is_active = FALSE, revoked_at = NOW(), refresh_token_hash = NULL
       WHERE actor_type = $1 AND actor_id = $2 AND is_active = TRUE AND revoked_at IS NULL`,
      [ACTOR_TYPES.CLIENT_USER, row.user_id]
    );

    return {
      clientId: Number(row.client_id),
      userId: Number(row.user_id),
      clientCode: row.client_code,
    };
  });

  invalidateAuthContextUser(result.userId, ACTOR_TYPES.CLIENT_USER);
  await recordAuditLog({
    clientId: result.clientId,
    actorType: ACTOR_TYPES.CLIENT_USER,
    actorId: result.userId,
    action: 'PASSWORD_RESET_COMPLETED',
    entityType: 'client_user',
    entityId: result.userId,
    req,
  });
  return { clientCode: result.clientCode };
}
