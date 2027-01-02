import crypto from 'node:crypto';
import { ACTOR_TYPES, resolveSidebarConfig, resolveSidebarLabels, USER_ROLES } from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import { getIo } from '../../config/socket.js';
import { env } from '../../config/env.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { whatsappProvider } from '../whatsapp/whatsappProvider.adapter.js';
import { invalidateAuthContextUser } from '../../services/authContextCache.js';
import { loadUserPermissions } from '../../services/permissions.service.js';
import { getGlobalSidebarConfig } from '../../services/sidebarSettings.service.js';
import { AppError } from '../../utils/appError.js';
import { hashToken, signAccessToken, signRefreshToken, verifyRefreshToken } from '../../utils/jwt.js';
import { hashPassword, needsPasswordRehash, verifyDummyPassword, verifyPassword } from '../../utils/password.js';
import { parseDeviceNameFromUserAgent } from '../../utils/userAgent.js';

function refreshExpiryDate() {
  return new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
}

// Real client IP: trust Express req.ip first (app.set('trust proxy', 1) handles
// X-Forwarded-For safely), then fall back to proxy headers / socket address.
// Normalizes IPv6 loopback (::1) and IPv6-mapped IPv4 (::ffff:127.0.0.1 -> 127.0.0.1).
function normalizeIp(raw) {
  if (!raw) return null;
  let ip = String(raw).trim();
  if (!ip) return null;
  // Strip brackets and port from [::1]:3000
  if (ip.startsWith('[')) {
    const endBracket = ip.indexOf(']');
    if (endBracket !== -1) ip = ip.slice(1, endBracket);
  } else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.split(':')[0];
  }
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1') return '127.0.0.1';
  return ip;
}

function getClientIp(req) {
  const realIp = req?.headers?.['x-real-ip'];
  const forwarded = req?.headers?.['x-forwarded-for'];
  const forwardedFirst = Array.isArray(forwarded)
    ? forwarded[0]
    : typeof forwarded === 'string'
      ? forwarded.split(',')[0]
      : null;

  const candidate =
    req?.ip ||
    forwardedFirst ||
    (typeof realIp === 'string' ? realIp : null) ||
    req?.socket?.remoteAddress ||
    req?.connection?.remoteAddress ||
    null;

  return normalizeIp(candidate);
}

async function logLoginAttempt({ clientId = null, actorType, actorId = null, email, status, failureReason = null, req }) {
  try {
    await query(
      `INSERT INTO login_history (client_id, actor_type, actor_id, email, status, failure_reason, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        clientId,
        actorType,
        actorId,
        email,
        status,
        failureReason,
        getClientIp(req),
        req?.get?.('user-agent') || null,
      ]
    );
  } catch (err) {
    console.error('[LoginHistory Warning]', err.message);
  }
}

export async function loginUser({ email, password, clientCode, deviceName, deviceFingerprint, replaceOldest, portal }, req) {
  const normalizedEmail = email.trim().toLowerCase();
  const normalizedCode = clientCode ? clientCode.trim().toLowerCase() : '';
  const cleanFingerprint = deviceFingerprint ? deviceFingerprint.trim() : '';

  // 1. Try Super Admin first when no clientCode was explicitly passed and portal !== 'client'
  if (!normalizedCode && portal !== 'client') {
    const adminRes = await query(
      `SELECT id, full_name, email, password_hash, is_active
       FROM system_admins
       WHERE LOWER(email) = $1`,
      [normalizedEmail]
    );
    const admin = adminRes.rows[0];
    if (admin) {
      if (portal === 'client') {
        await logLoginAttempt({ actorType: ACTOR_TYPES.SUPER_ADMIN, actorId: admin.id, email: normalizedEmail, status: 'blocked', failureReason: 'Super admin attempted client login', req });
        throw new AppError('Platform Super Admins must sign in via the Super Admin Portal (/admin/login).', {
          statusCode: 403,
          code: 'SUPER_ADMIN_PORTAL_ONLY',
        });
      }
      if (!admin.is_active) {
        await logLoginAttempt({ actorType: ACTOR_TYPES.SUPER_ADMIN, actorId: admin.id, email: normalizedEmail, status: 'blocked', failureReason: 'Account inactive', req });
        throw new AppError('Super Admin account is inactive.', { statusCode: 403, code: 'ACCOUNT_INACTIVE' });
      }

      const ok = await verifyPassword(password, admin.password_hash);
      if (!ok) {
        await logLoginAttempt({ actorType: ACTOR_TYPES.SUPER_ADMIN, actorId: admin.id, email: normalizedEmail, status: 'failed', failureReason: 'Invalid password', req });
        await recordAuditLog({ actorType: ACTOR_TYPES.SUPER_ADMIN, actorId: admin.id, action: 'LOGIN_FAILED', entityType: 'system_admin', entityId: admin.id, req });
        throw new AppError('Invalid email or password.', { statusCode: 401, code: 'INVALID_CREDENTIALS' });
      }
      if (needsPasswordRehash(admin.password_hash)) {
        hashPassword(password)
          .then((newHash) => query(`UPDATE system_admins SET password_hash = $1 WHERE id = $2`, [newHash, admin.id]))
          .catch(() => {});
      }

      const resolvedDeviceName = parseDeviceNameFromUserAgent(req?.get?.('user-agent'), deviceName);
      const { sessionId, accessToken, refreshToken, revokedCount } = await withTransaction(async (tx) => {
        const fingerprint = cleanFingerprint || crypto.randomUUID();
        // Strict 1-active-device-per-account limit: revoke all existing active sessions for this super_admin.
        const revokedRes = await tx.query(
          `UPDATE user_devices
           SET is_active = FALSE, revoked_at = NOW(), refresh_token_hash = NULL
           WHERE actor_type = $1 AND actor_id = $2 AND is_active = TRUE AND revoked_at IS NULL`,
          [ACTOR_TYPES.SUPER_ADMIN, admin.id]
        );
        const deviceInsert = await tx.query(
          `INSERT INTO user_devices (client_id, actor_type, actor_id, device_fingerprint, device_name, user_agent, ip_address, refresh_expires_at)
           VALUES (NULL, $1, $2, $3, $4, $5, $6, $7)
           RETURNING id`,
          [
            ACTOR_TYPES.SUPER_ADMIN,
            admin.id,
            fingerprint,
            resolvedDeviceName,
            req?.get?.('user-agent') || null,
            getClientIp(req),
            refreshExpiryDate(),
          ]
        );
        const sid = Number(deviceInsert.rows[0].id);

        const access = signAccessToken({
          sub: Number(admin.id),
          actorType: ACTOR_TYPES.SUPER_ADMIN,
          role: USER_ROLES.SUPER_ADMIN,
          sessionId: sid,
        });
        const refresh = signRefreshToken({
          sub: Number(admin.id),
          actorType: ACTOR_TYPES.SUPER_ADMIN,
          sessionId: sid,
        });

        await tx.query(`UPDATE user_devices SET refresh_token_hash = $1 WHERE id = $2`, [hashToken(refresh), sid]);
        await tx.query(`UPDATE system_admins SET last_login_at = NOW() WHERE id = $1`, [admin.id]);

        return { sessionId: sid, accessToken: access, refreshToken: refresh, revokedCount: revokedRes.rowCount || 0 };
      });

      invalidateAuthContextUser(admin.id, ACTOR_TYPES.SUPER_ADMIN);
      if (revokedCount > 0) {
        getIo()
          ?.to(`user:${ACTOR_TYPES.SUPER_ADMIN}:${admin.id}`)
          .emit('session:replaced', { newSessionId: sessionId });
        await recordAuditLog({
          actorType: ACTOR_TYPES.SUPER_ADMIN,
          actorId: admin.id,
          action: 'DEVICE_SESSION_REPLACED',
          entityType: 'system_admin',
          entityId: admin.id,
          metadata: { revokedCount, sessionId },
          req,
        });
      }

      await logLoginAttempt({ actorType: ACTOR_TYPES.SUPER_ADMIN, actorId: admin.id, email: normalizedEmail, status: 'success', req });
      await recordAuditLog({ actorType: ACTOR_TYPES.SUPER_ADMIN, actorId: admin.id, action: 'LOGIN_SUCCESS', entityType: 'system_admin', entityId: admin.id, metadata: { sessionId }, req });

      return {
        accessToken,
        refreshToken,
        user: {
          id: Number(admin.id),
          actorType: ACTOR_TYPES.SUPER_ADMIN,
          role: USER_ROLES.SUPER_ADMIN,
          fullName: admin.full_name,
          email: admin.email,
          clientId: null,
          clientCode: null,
          clientName: 'Platform Administration',
          permissions: ['*'],
          enabledModules: ['*'],
          requireSendVerification: Boolean(env.requireSendVerification),
        },
      };
    }
  }

  // 2. Client Admin / Staff lookup
  const userRes = normalizedCode
    ? await query(
        `SELECT u.id, u.client_id, u.full_name, u.email, u.username, u.password_hash, u.user_type, u.is_active, u.deleted_at,
                c.client_code, c.name AS client_name, c.status AS client_status,
                c.is_active AS client_is_active, c.deleted_at AS client_deleted_at,
                c.sidebar_config AS client_sidebar_config
         FROM client_users u
         JOIN clients c ON c.id = u.client_id
         WHERE LOWER(c.client_code) = $1 AND LOWER(u.email) = $2`,
        [normalizedCode, normalizedEmail]
      )
    : await query(
        `SELECT u.id, u.client_id, u.full_name, u.email, u.username, u.password_hash, u.user_type, u.is_active, u.deleted_at,
                c.client_code, c.name AS client_name, c.status AS client_status,
                c.is_active AS client_is_active, c.deleted_at AS client_deleted_at,
                c.sidebar_config AS client_sidebar_config
         FROM client_users u
         JOIN clients c ON c.id = u.client_id
         WHERE LOWER(u.email) = $1 AND u.deleted_at IS NULL AND c.deleted_at IS NULL`,
        [normalizedEmail]
      );

  if (userRes.rows.length > 1) {
    throw new AppError(
      'Multiple workspaces match this email. Please sign in using your shop\'s direct URL (/shop/<slug> or <slug>.localhost:3000).',
      {
        statusCode: 409,
        code: 'TENANT_SELECTION_REQUIRED',
      }
    );
  }

  const user = userRes.rows[0];
  if (!user) {
    await verifyDummyPassword(password);
    await logLoginAttempt({ actorType: 'unknown', email: normalizedEmail, status: 'failed', failureReason: 'User not found', req });
    throw new AppError('Invalid email or password.', { statusCode: 401, code: 'INVALID_CREDENTIALS' });
  }

  if (!user.client_is_active || user.client_status !== 'active' || user.client_deleted_at) {
    await logLoginAttempt({ clientId: user.client_id, actorType: ACTOR_TYPES.CLIENT_USER, actorId: user.id, email: normalizedEmail, status: 'blocked', failureReason: 'Client inactive', req });
    throw new AppError('This client organization is currently deactivated or suspended.', {
      statusCode: 403,
      code: 'CLIENT_INACTIVE',
    });
  }

  if (!user.is_active || user.deleted_at) {
    await logLoginAttempt({ clientId: user.client_id, actorType: ACTOR_TYPES.CLIENT_USER, actorId: user.id, email: normalizedEmail, status: 'blocked', failureReason: 'User deactivated', req });
    throw new AppError('Your user account has been deactivated.', {
      statusCode: 403,
      code: 'ACCOUNT_DEACTIVATED',
    });
  }

  const passwordValid = await verifyPassword(password, user.password_hash);
  if (!passwordValid) {
    await logLoginAttempt({ clientId: user.client_id, actorType: ACTOR_TYPES.CLIENT_USER, actorId: user.id, email: normalizedEmail, status: 'failed', failureReason: 'Invalid password', req });
    await recordAuditLog({ clientId: user.client_id, actorType: ACTOR_TYPES.CLIENT_USER, actorId: user.id, action: 'LOGIN_FAILED', entityType: 'client_user', entityId: user.id, req });
    throw new AppError('Invalid email or password.', { statusCode: 401, code: 'INVALID_CREDENTIALS' });
  }
  if (needsPasswordRehash(user.password_hash)) {
    hashPassword(password)
      .then((newHash) => query(`UPDATE client_users SET password_hash = $1 WHERE id = $2`, [newHash, user.id]))
      .catch(() => {});
  }

  if (portal === 'admin') {
    await logLoginAttempt({
      clientId: user.client_id,
      actorType: ACTOR_TYPES.CLIENT_USER,
      actorId: user.id,
      email: normalizedEmail,
      status: 'blocked',
      failureReason: 'Client user attempted super admin login',
      req,
    });
    throw new AppError(
      'This portal is strictly for Platform Super Admin. Client Owners & Staff must sign in via Client Login.',
      { statusCode: 403, code: 'ADMIN_PORTAL_ONLY' }
    );
  }

  const resolvedDeviceName = parseDeviceNameFromUserAgent(req?.get?.('user-agent'), deviceName);
  const { sessionId, accessToken, refreshToken, revokedCount } = await withTransaction(async (tx) => {
    const fingerprint = cleanFingerprint || crypto.randomUUID();
    // Strict 1-active-device-per-account limit: revoke all existing active sessions for this client_user.
    const revokedRes = await tx.query(
      `UPDATE user_devices
       SET is_active = FALSE, revoked_at = NOW(), refresh_token_hash = NULL
       WHERE client_id = $1 AND actor_type = $2 AND actor_id = $3 AND is_active = TRUE AND revoked_at IS NULL`,
      [user.client_id, ACTOR_TYPES.CLIENT_USER, user.id]
    );
    const deviceInsert = await tx.query(
      `INSERT INTO user_devices (client_id, actor_type, actor_id, device_fingerprint, device_name, user_agent, ip_address, refresh_expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        user.client_id,
        ACTOR_TYPES.CLIENT_USER,
        user.id,
        fingerprint,
        resolvedDeviceName,
        req?.get?.('user-agent') || null,
        getClientIp(req),
        refreshExpiryDate(),
      ]
    );
    const sid = Number(deviceInsert.rows[0].id);

    const access = signAccessToken({
      sub: Number(user.id),
      actorType: ACTOR_TYPES.CLIENT_USER,
      clientId: Number(user.client_id),
      role: user.user_type,
      sessionId: sid,
    });
    const refresh = signRefreshToken({
      sub: Number(user.id),
      actorType: ACTOR_TYPES.CLIENT_USER,
      clientId: Number(user.client_id),
      sessionId: sid,
    });

    await tx.query(`UPDATE user_devices SET refresh_token_hash = $1 WHERE id = $2`, [hashToken(refresh), sid]);
    await tx.query(`UPDATE client_users SET last_login_at = NOW() WHERE id = $1`, [user.id]);

    return { sessionId: sid, accessToken: access, refreshToken: refresh, revokedCount: revokedRes.rowCount || 0 };
  });

  invalidateAuthContextUser(user.id, ACTOR_TYPES.CLIENT_USER);
  if (revokedCount > 0) {
    getIo()
      ?.to(`user:${ACTOR_TYPES.CLIENT_USER}:${user.id}`)
      .emit('session:replaced', { newSessionId: sessionId });
    await recordAuditLog({
      clientId: user.client_id,
      actorType: ACTOR_TYPES.CLIENT_USER,
      actorId: user.id,
      action: 'DEVICE_SESSION_REPLACED',
      entityType: 'client_user',
      entityId: user.id,
      metadata: { revokedCount, sessionId },
      req,
    });
  }

  const [permResult, modRes, globalSidebarConfig] = await Promise.all([
    loadUserPermissions(user.client_id, user.id, user.user_type),
    query(`SELECT module_key FROM client_modules WHERE client_id = $1 AND is_enabled = TRUE`, [user.client_id]),
    getGlobalSidebarConfig(),
  ]);
  const permCodes = permResult.permissions;
  const sidebarConfig = resolveSidebarConfig(globalSidebarConfig, user.client_sidebar_config);
  const sidebarLabels = resolveSidebarLabels(globalSidebarConfig, user.client_sidebar_config);

  await logLoginAttempt({ clientId: user.client_id, actorType: ACTOR_TYPES.CLIENT_USER, actorId: user.id, email: normalizedEmail, status: 'success', req });
  await recordAuditLog({
    clientId: user.client_id,
    actorType: ACTOR_TYPES.CLIENT_USER,
    actorId: user.id,
    action: 'LOGIN_SUCCESS',
    entityType: 'client_user',
    entityId: user.id,
    metadata: { sessionId },
    req,
  });

  return {
    accessToken,
    refreshToken,
    user: {
      id: Number(user.id),
      actorType: ACTOR_TYPES.CLIENT_USER,
      role: user.user_type,
      fullName: user.full_name,
      email: user.email,
      username: user.username || null,
      clientId: Number(user.client_id),
      clientCode: user.client_code,
      clientName: user.client_name,
      permissions: permCodes,
      enabledModules: modRes.rows.map((r) => r.module_key),
      sidebarConfig,
      sidebarLabels,
      requireSendVerification: Boolean(env.requireSendVerification),
    },
  };
}

const REFRESH_GRACE_TTL_MS = 10_000;
const inflightRefreshByHash = new Map();
const recentRefreshByHash = new Map();

function getCachedGraceRefresh(incomingHash) {
  const entry = recentRefreshByHash.get(incomingHash);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    recentRefreshByHash.delete(incomingHash);
    return null;
  }
  return entry.result;
}

export async function refreshSessionTokens(rawRefreshToken, req, callingSlug = null, portal = null) {
  let decoded;
  try {
    decoded = verifyRefreshToken(rawRefreshToken);
  } catch {
    throw new AppError('Invalid or expired refresh token.', { statusCode: 401, code: 'INVALID_REFRESH_TOKEN' });
  }

  const { sub, actorType, sessionId } = decoded;
  const incomingHash = hashToken(rawRefreshToken);

  if (portal === 'admin' && actorType !== ACTOR_TYPES.SUPER_ADMIN) {
    throw new AppError(
      'Session scope mismatch: Client sessions cannot be used in the Super Admin portal.',
      { statusCode: 401, code: 'SESSION_SCOPE_MISMATCH' }
    );
  }
  if (portal === 'client' && actorType !== ACTOR_TYPES.CLIENT_USER) {
    throw new AppError(
      'Session scope mismatch: Super Admin sessions cannot be used in a client portal.',
      { statusCode: 401, code: 'SESSION_SCOPE_MISMATCH' }
    );
  }

  // Deduplicate concurrent / rapid duplicate refresh calls using the same token
  // (e.g., React StrictMode double-mounts or parallel tabs reloading together).
  if (inflightRefreshByHash.has(incomingHash)) {
    return inflightRefreshByHash.get(incomingHash);
  }
  const graceHit = getCachedGraceRefresh(incomingHash);
  if (graceHit) {
    return graceHit;
  }

  const work = (async () => {
    const sessionRes = await query(
      `SELECT id, client_id, actor_type, actor_id, refresh_token_hash, refresh_expires_at, is_active, revoked_at,
              EXISTS (
                SELECT 1 FROM user_devices newer
                WHERE newer.actor_type = $2
                  AND newer.actor_id = $3
                  AND newer.id > $1
                  AND newer.is_active = TRUE
                  AND newer.revoked_at IS NULL
              ) AS replaced_by_newer
       FROM user_devices
       WHERE id = $1 AND actor_type = $2 AND actor_id = $3`,
      [sessionId, actorType, sub]
    );
    const session = sessionRes.rows[0];

    if (!session || !session.is_active || session.revoked_at || session.refresh_token_hash !== incomingHash) {
      if (session && session.is_active && !session.revoked_at && session.refresh_token_hash !== incomingHash) {
        // Refresh token reuse detected outside grace window: revoke the active session family immediately.
        await query(
          `UPDATE user_devices SET is_active = FALSE, revoked_at = NOW(), refresh_token_hash = NULL WHERE id = $1`,
          [session.id]
        ).catch(() => {});
      }
      if (session?.replaced_by_newer) {
        throw new AppError('You were signed out because this account was logged in on another device.', {
          statusCode: 401,
          code: 'SESSION_REPLACED',
        });
      }
      throw new AppError('Refresh session is no longer valid.', { statusCode: 401, code: 'SESSION_REVOKED' });
    }

    if (new Date(session.refresh_expires_at) <= new Date()) {
      throw new AppError('Refresh session expired. Please log in again.', { statusCode: 401, code: 'SESSION_EXPIRED' });
    }

    // --- SCOPE MISMATCH: reject cross-subdomain cookie reuse ---
    // If the request comes from a tenant subdomain (<slug>.localhost or <slug>.<base>),
    // the session must belong to that exact client workspace.
    // Super Admin sessions (client_id IS NULL) are never valid for a shop subdomain.
    if (callingSlug) {
      if (actorType === ACTOR_TYPES.SUPER_ADMIN || session.client_id === null) {
        throw new AppError(
          'Session scope mismatch: Super Admin sessions cannot be used from a shop subdomain.',
          { statusCode: 401, code: 'SESSION_SCOPE_MISMATCH' }
        );
      }
      // Verify the session's client matches the calling slug
      const clientRes = await query(
        `SELECT client_code FROM clients WHERE id = $1 AND deleted_at IS NULL`,
        [session.client_id]
      );
      const sessionSlug = clientRes.rows[0]?.client_code || null;
      if (!sessionSlug || sessionSlug !== callingSlug) {
        throw new AppError(
          'Session scope mismatch: this session belongs to a different workspace.',
          { statusCode: 401, code: 'SESSION_SCOPE_MISMATCH' }
        );
      }
    }

    let role = USER_ROLES.SUPER_ADMIN;
    if (actorType === ACTOR_TYPES.CLIENT_USER) {
      const userRes = await query(
        `SELECT u.user_type, u.is_active, u.deleted_at, c.status AS client_status, c.is_active AS client_is_active
         FROM client_users u
         JOIN clients c ON c.id = u.client_id
         WHERE u.id = $1 AND u.client_id = $2`,
        [sub, session.client_id]
      );
      const u = userRes.rows[0];
      if (!u || !u.is_active || u.deleted_at || !u.client_is_active || u.client_status !== 'active') {
        throw new AppError('Account or organization is inactive.', { statusCode: 403, code: 'ACCOUNT_INACTIVE' });
      }
      role = u.user_type;
    }

    const accessToken = signAccessToken({
      sub: Number(sub),
      actorType,
      clientId: session.client_id ? Number(session.client_id) : undefined,
      role,
      sessionId: Number(sessionId),
    });

    const refreshToken = signRefreshToken({
      sub: Number(sub),
      actorType,
      clientId: session.client_id ? Number(session.client_id) : undefined,
      sessionId: Number(sessionId),
    });

    await query(
      `UPDATE user_devices
       SET refresh_token_hash = $1,
           refresh_expires_at = $2,
           ip_address = COALESCE($3, ip_address),
           last_seen_at = NOW()
       WHERE id = $4`,
      [hashToken(refreshToken), refreshExpiryDate(), getClientIp(req), sessionId]
    );

    const result = { accessToken, refreshToken, actorType };
    recentRefreshByHash.set(incomingHash, {
      result,
      expiresAt: Date.now() + REFRESH_GRACE_TTL_MS,
    });
    return result;
  })();

  inflightRefreshByHash.set(incomingHash, work);
  try {
    return await work;
  } finally {
    inflightRefreshByHash.delete(incomingHash);
  }
}

export async function logoutSession(authContext, req) {
  await query(
    `UPDATE user_devices SET is_active = FALSE, revoked_at = NOW(), refresh_token_hash = NULL WHERE id = $1`,
    [authContext.sessionId]
  );

  await whatsappProvider.disconnectAllForClient(authContext.clientId ?? null).catch(() => {});

  await recordAuditLog({
    clientId: authContext.clientId,
    actorType: authContext.actorType,
    actorId: authContext.userId,
    action: 'LOGOUT',
    entityType: 'user_device',
    entityId: authContext.sessionId,
    req,
  });
}

export async function listMySessions(authContext) {
  const res = await query(
    `SELECT id, device_name, ip_address, user_agent, is_active, last_seen_at, created_at, refresh_expires_at
     FROM user_devices
     WHERE actor_type = $1 AND actor_id = $2 AND is_active = TRUE AND revoked_at IS NULL
     ORDER BY last_seen_at DESC`,
    [authContext.actorType, authContext.userId]
  );
  return res.rows.map((row) => ({
    ...row,
    id: Number(row.id),
    isCurrent: Number(row.id) === authContext.sessionId,
  }));
}

export async function revokeMySession(authContext, targetSessionId, req) {
  const res = await query(
    `UPDATE user_devices
     SET is_active = FALSE, revoked_at = NOW(), refresh_token_hash = NULL
     WHERE id = $1 AND actor_type = $2 AND actor_id = $3 AND revoked_at IS NULL
     RETURNING id`,
    [targetSessionId, authContext.actorType, authContext.userId]
  );

  if (res.rowCount === 0) {
    throw new AppError('Active session not found for this user.', { statusCode: 404, code: 'SESSION_NOT_FOUND' });
  }

  await recordAuditLog({
    clientId: authContext.clientId,
    actorType: authContext.actorType,
    actorId: authContext.userId,
    action: 'SESSION_REVOKED',
    entityType: 'user_device',
    entityId: Number(targetSessionId),
    req,
  });
}