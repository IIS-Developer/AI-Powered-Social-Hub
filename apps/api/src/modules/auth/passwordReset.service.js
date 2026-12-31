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
  const senderAccount = senderRes.rows[0];
  if (!senderAccount) {
    await recordAuditLog({
      clientId: user.client_id,
      actorType: ACTOR_TYPES.CLIENT_USER,
      actorId: user.id,
      action: 'PASSWORD_RESET_NO_WHATSAPP_SENDER',
      entityType: 'client_user',
      entityId: user.id,
      req,
    });
    throw new AppError(
      'No connected WhatsApp sender is available for your workspace. Please ask your workspace admin to connect WhatsApp first.',
      { statusCode: 503, code: 'WHATSAPP_SENDER_UNAVAILABLE' }
    );
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + RESET_TTL_MS);

  const insertRes = await query(
    `INSERT INTO password_reset_tokens (client_id, user_id, token_hash, phone_normalized, expires_at, requested_ip)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [user.client_id, user.id, tokenHash, normalizedPhone, expiresAt, req?.ip || null]
  );
  const tokenRowId = insertRes.rows[0]?.id;

  const origin = resolveResetOrigin(req, user.client_code);
  const shopQuery = normalizedCode ? `&shop=${encodeURIComponent(user.client_code)}` : '';
  const resetUrl = `${origin}/reset-password?token=${encodeURIComponent(rawToken)}${shopQuery}`;

  const text = [
    `Hello ${user.full_name || 'there'},`,
    `Reset your ${user.client_name} password using this link (expires in 15 minutes):`,
    resetUrl,
    `If you did not request this, you can safely ignore this message.`,
  ].join('\n\n');

  let sendResult;
  try {
    sendResult = await whatsappProvider.sendText({ account: senderAccount, toMobile: normalizedPhone, text });
  } catch (err) {
    sendResult = { ok: false, errorCode: 'SEND_FAILED', error: err?.message || 'WhatsApp send failed' };
  }

  if (!sendResult?.ok) {
    if (tokenRowId) {
      await query(`DELETE FROM password_reset_tokens WHERE id = $1`, [tokenRowId]).catch(() => {});
    }
    await recordAuditLog({
      clientId: user.client_id,
      actorType: ACTOR_TYPES.CLIENT_USER,
      actorId: user.id,
      action: 'PASSWORD_RESET_SEND_FAILED',
      entityType: 'client_user',
      entityId: user.id,
      metadata: { errorCode: sendResult?.errorCode || null, error: sendResult?.error || null },
      req,
    });
    throw new AppError(
      sendResult?.error || 'Could not deliver the WhatsApp reset link. Please check your workspace WhatsApp connection and try again.',
      { statusCode: 503, code: 'WHATSAPP_SENDER_UNAVAILABLE' }
    );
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
