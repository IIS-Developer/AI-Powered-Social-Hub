import crypto from 'node:crypto';
import { ACTOR_TYPES } from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import { env } from '../../config/env.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { invalidateAuthContextUser } from '../../services/authContextCache.js';
import { AppError } from '../../utils/appError.js';
import { hashToken } from '../../utils/jwt.js';
import { hashPassword } from '../../utils/password.js';
import { normalizeIndianMobile, phoneLookupKeys, phonesMatch } from '../../utils/phone.js';
import { whatsappProvider } from '../whatsapp/whatsappProvider.adapter.js';

const RESET_TTL_MS = 15 * 60 * 1000;
const COOLDOWN_MS = 2 * 60 * 1000;

let resetSchemaPromise = null;

export async function ensurePasswordResetSchema() {
  if (!resetSchemaPromise) {
    resetSchemaPromise = (async () => {
      await query(`
        CREATE TABLE IF NOT EXISTS password_reset_tokens (
          id BIGSERIAL PRIMARY KEY,
          client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          user_id BIGINT NOT NULL REFERENCES client_users(id) ON DELETE CASCADE,
          token_hash VARCHAR(64) NOT NULL UNIQUE,
          phone_normalized VARCHAR(20) NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          used_at TIMESTAMPTZ NULL,
          requested_ip VARCHAR(64) NULL,
          pending_delivery BOOLEAN NOT NULL DEFAULT FALSE,
          pending_reset_url TEXT NULL,
          delivered_at TIMESTAMPTZ NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await query(`
        ALTER TABLE password_reset_tokens
          ADD COLUMN IF NOT EXISTS pending_delivery BOOLEAN NOT NULL DEFAULT FALSE,
          ADD COLUMN IF NOT EXISTS pending_reset_url TEXT NULL,
          ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ NULL
      `);
    })().catch((err) => {
      resetSchemaPromise = null;
      throw err;
    });
  }
  return resetSchemaPromise;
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

export async function requestPasswordReset({ email, mobile, clientCode }, req) {
  await ensurePasswordResetSchema();

  const normalizedEmail = String(email || '').trim().toLowerCase();
  const normalizedPhone = normalizeIndianMobile(mobile);
  if (!normalizedPhone) {
    throw new AppError('Enter a valid 10-digit mobile number for +91.', {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      field: 'mobile',
    });
  }

  const normalizedCode = clientCode ? String(clientCode).trim().toLowerCase() : '';
  const keys = phoneLookupKeys(normalizedPhone);

  // Check 2-minute cooldown for this phone number
  const recentRes = await query(
    `SELECT id, created_at
     FROM password_reset_tokens
     WHERE phone_normalized = $1
       AND created_at > $2
     ORDER BY created_at DESC
     LIMIT 1`,
    [normalizedPhone, new Date(Date.now() - COOLDOWN_MS)]
  );
  if (recentRes.rowCount > 0) {
    return {
      accepted: true,
      cooldown: true,
      message: 'Please wait a few minutes. If this number is registered, a password reset link is being sent to your WhatsApp.',
    };
  }

  const userRes = normalizedCode
    ? await query(
        `SELECT u.id, u.client_id, u.full_name, u.email, u.mobile, u.is_active, u.deleted_at,
                c.client_code, c.name AS client_name, c.status AS client_status,
                c.is_active AS client_is_active, c.deleted_at AS client_deleted_at
         FROM client_users u
         JOIN clients c ON c.id = u.client_id
         WHERE LOWER(c.client_code) = $1
           AND LOWER(u.email) = $2
           AND u.deleted_at IS NULL
           AND c.deleted_at IS NULL
           AND u.mobile IS NOT NULL`,
        [normalizedCode, normalizedEmail]
      )
    : await query(
        `SELECT u.id, u.client_id, u.full_name, u.email, u.mobile, u.is_active, u.deleted_at,
                c.client_code, c.name AS client_name, c.status AS client_status,
                c.is_active AS client_is_active, c.deleted_at AS client_deleted_at
         FROM client_users u
         JOIN clients c ON c.id = u.client_id
         WHERE LOWER(u.email) = $1
           AND u.deleted_at IS NULL
           AND c.deleted_at IS NULL
           AND u.mobile IS NOT NULL`,
        [normalizedEmail]
      );

  const matchedUsers = userRes.rows.filter((u) => {
    if (!u.is_active || !u.client_is_active || u.client_status !== 'active') return false;
    if (String(u.email || '').trim().toLowerCase() !== normalizedEmail) return false;
    const digits = String(u.mobile || '').replace(/\D/g, '');
    if (!digits) return false;
    return keys.some((k) => digits === k || digits.endsWith(k)) && phonesMatch(digits, normalizedPhone);
  });

  if (matchedUsers.length > 1) {
    throw new AppError(
      'Multiple workspaces match this phone number. Please open your shop login link (/shop/<slug>) and use Forgot Password there.',
      { statusCode: 409, code: 'TENANT_SELECTION_REQUIRED' }
    );
  }

  const user = matchedUsers[0];
  if (!user) {
    return {
      accepted: true,
      message: 'Please wait a few minutes. If this number is registered, a password reset link is being sent to your WhatsApp.',
    };
  }

  // Send via the client organization's own connected WhatsApp account (never Super Admin)
  const senderRes = await query(
    `SELECT *
     FROM whatsapp_accounts
     WHERE client_id = $1 AND is_active = TRUE AND status = 'connected'
     ORDER BY id ASC
     LIMIT 1`,
    [user.client_id]
  );
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + RESET_TTL_MS);

  const origin = resolveResetOrigin(req, user.client_code);
  const shopQuery = normalizedCode ? `&shop=${encodeURIComponent(user.client_code)}` : '';
  const resetUrl = `${origin}/reset-password?token=${encodeURIComponent(rawToken)}${shopQuery}`;

  const text = [
    `Hello ${user.full_name || 'there'},`,
    `Reset your ${user.client_name} password using this link (expires in 15 minutes):`,
    resetUrl,
    `If you did not request this, you can safely ignore this message.`,
  ].join('\n\n');

  const senderAccount = senderRes.rows[0];
  if (!senderAccount) {
    await query(
      `INSERT INTO password_reset_tokens
         (client_id, user_id, token_hash, phone_normalized, expires_at, requested_ip, pending_delivery, pending_reset_url)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7)`,
      [user.client_id, user.id, tokenHash, normalizedPhone, expiresAt, req?.ip || null, resetUrl]
    );
    await recordAuditLog({
      clientId: user.client_id,
      actorType: ACTOR_TYPES.CLIENT_USER,
      actorId: user.id,
      action: 'PASSWORD_RESET_QUEUED_PENDING_WHATSAPP',
      entityType: 'client_user',
      entityId: user.id,
      req,
    });
    return {
      accepted: true,
      queued: true,
      message:
        'Please wait a few minutes. Your reset link is queued and will be sent to your WhatsApp as soon as your workspace WhatsApp is connected (expires in 15 minutes).',
    };
  }

  const insertRes = await query(
    `INSERT INTO password_reset_tokens
       (client_id, user_id, token_hash, phone_normalized, expires_at, requested_ip, pending_delivery, pending_reset_url)
     VALUES ($1, $2, $3, $4, $5, $6, FALSE, NULL)
     RETURNING id`,
    [user.client_id, user.id, tokenHash, normalizedPhone, expiresAt, req?.ip || null]
  );
  const tokenRowId = insertRes.rows[0]?.id;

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
      action: 'PASSWORD_RESET_QUEUED_AFTER_SEND_FAIL',
      entityType: 'client_user',
      entityId: user.id,
      metadata: { errorCode: sendResult?.errorCode || null, error: sendResult?.error || null },
      req,
    });
    return {
      accepted: true,
      queued: true,
      message:
        'Please wait a few minutes. Your reset link is queued and will be sent to your WhatsApp as soon as your workspace WhatsApp is connected (expires in 15 minutes).',
    };
  }

  if (tokenRowId) {
    await query(`UPDATE password_reset_tokens SET delivered_at = NOW() WHERE id = $1`, [tokenRowId]).catch(() => {});
  }

  await recordAuditLog({
    clientId: user.client_id,
    actorType: ACTOR_TYPES.CLIENT_USER,
    actorId: user.id,
    action: 'PASSWORD_RESET_REQUESTED',
    entityType: 'client_user',
    entityId: user.id,
    req,
  });

  return {
    accepted: true,
    message: 'Please wait a few minutes. If this number is registered, a password reset link is being sent to your WhatsApp.',
  };
}

export async function flushPendingPasswordResetsForClient(clientId, accountOverride = null) {
  if (!clientId) return { sent: 0, expired: 0 };
  await ensurePasswordResetSchema();

  // Expire stale pending links first so expired links are never delivered
  const expiredRes = await query(
    `UPDATE password_reset_tokens
     SET pending_delivery = FALSE, pending_reset_url = NULL
     WHERE client_id = $1
       AND pending_delivery = TRUE
       AND (expires_at <= NOW() OR used_at IS NOT NULL)`,
    [clientId]
  );

  const pendingRes = await query(
    `SELECT t.id, t.user_id, t.phone_normalized, t.pending_reset_url,
            u.full_name, c.name AS client_name
     FROM password_reset_tokens t
     JOIN client_users u ON u.id = t.user_id AND u.client_id = t.client_id
     JOIN clients c ON c.id = t.client_id
     WHERE t.client_id = $1
       AND t.pending_delivery = TRUE
       AND t.used_at IS NULL
       AND t.expires_at > NOW()
       AND t.pending_reset_url IS NOT NULL
     ORDER BY t.created_at ASC`,
    [clientId]
  );

  if (pendingRes.rowCount === 0) {
    return { sent: 0, expired: expiredRes.rowCount || 0 };
  }

  let senderAccount = accountOverride;
  if (!senderAccount) {
    const accRes = await query(
      `SELECT *
       FROM whatsapp_accounts
       WHERE client_id = $1 AND is_active = TRUE AND status = 'connected'
       ORDER BY id ASC
       LIMIT 1`,
      [clientId]
    );
    senderAccount = accRes.rows[0] || null;
  }
  if (!senderAccount) {
    return { sent: 0, expired: expiredRes.rowCount || 0 };
  }

  let sentCount = 0;
  for (const row of pendingRes.rows) {
    const text = [
      `Hello ${row.full_name || 'there'},`,
      `Reset your ${row.client_name} password using this link (expires in 15 minutes):`,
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
          action: 'PASSWORD_RESET_DELIVERED_ON_CONNECT',
          entityType: 'client_user',
          entityId: row.user_id,
        });
      }
    } catch (err) {
      console.error('[PasswordReset Flush Warning]', err?.message || err);
    }
  }

  return { sent: sentCount, expired: expiredRes.rowCount || 0 };
}

export async function completePasswordReset({ token, newPassword }, req) {
  await ensurePasswordResetSchema();

  const tokenHash = hashToken(String(token || '').trim());
  const passwordHash = await hashPassword(newPassword);

  const result = await withTransaction(async (tx) => {
    const tokRes = await tx.query(
      `SELECT t.id, t.client_id, t.user_id, t.expires_at, t.used_at,
              u.is_active AS user_active, u.deleted_at AS user_deleted_at,
              c.client_code, c.status AS client_status, c.is_active AS client_active, c.deleted_at AS client_deleted_at
       FROM password_reset_tokens t
       JOIN client_users u ON u.id = t.user_id AND u.client_id = t.client_id
       JOIN clients c ON c.id = t.client_id
       WHERE t.token_hash = $1
       FOR UPDATE`,
      [tokenHash]
    );
    const row = tokRes.rows[0];

    if (!row || row.used_at || new Date(row.expires_at) <= new Date()) {
      throw new AppError('This password reset link is invalid or has expired. Please request a new one.', {
        statusCode: 400,
        code: 'INVALID_RESET_TOKEN',
      });
    }

    if (!row.user_active || row.user_deleted_at || !row.client_active || row.client_deleted_at || row.client_status !== 'active') {
      throw new AppError('This account or organization is no longer active.', {
        statusCode: 403,
        code: 'ACCOUNT_INACTIVE',
      });
    }

    await tx.query(
      `UPDATE client_users SET password_hash = $1, updated_at = NOW() WHERE id = $2 AND client_id = $3`,
      [passwordHash, row.user_id, row.client_id]
    );

    await tx.query(
      `UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1`,
      [row.id]
    );

    // Revoke all active device sessions for this user so old sessions are signed out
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

  return {
    clientCode: result.clientCode,
  };
}
