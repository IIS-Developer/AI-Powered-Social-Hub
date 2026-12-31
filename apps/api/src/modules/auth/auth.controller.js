import { ACTOR_TYPES, loginSchema, refreshTokenSchema, USER_ROLES } from '@social-hub/shared';
import { query } from '../../config/db.js';
import { env } from '../../config/env.js';
import { getEffectiveSidebarConfigForClient } from '../../services/sidebarSettings.service.js';
import { AppError } from '../../utils/appError.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { parseCookies } from '../../utils/jwt.js';
import * as authService from './auth.service.js';

const isSecureCookieEnv = env.nodeEnv === 'production' || Boolean(process.env.VERCEL);

const COOKIE_BASE_OPTIONS = {
  httpOnly: true,
  sameSite: isSecureCookieEnv ? 'none' : 'lax',
  secure: isSecureCookieEnv,
  path: '/',
};

const ADMIN_ACCESS_COOKIE = 'sh_admin_access_token';
const ADMIN_REFRESH_COOKIE = 'sh_admin_refresh_token';
const CLIENT_ACCESS_COOKIE = 'sh_client_access_token';
const CLIENT_REFRESH_COOKIE = 'sh_client_refresh_token';

function setAuthCookies(res, accessToken, refreshToken, actorType) {
  const isAdmin = actorType === ACTOR_TYPES.SUPER_ADMIN;
  const accessCookie = isAdmin ? ADMIN_ACCESS_COOKIE : CLIENT_ACCESS_COOKIE;
  const refreshCookie = isAdmin ? ADMIN_REFRESH_COOKIE : CLIENT_REFRESH_COOKIE;

  res.cookie(accessCookie, accessToken, {
    ...COOKIE_BASE_OPTIONS,
    maxAge: 15 * 60 * 1000,
  });
  // Session cookie (no maxAge): the refresh token lives only for the browser
  // session, so closing the browser logs the user out. The DB-side
  // refresh_expires_at still bounds it if the browser stays open.
  res.cookie(refreshCookie, refreshToken, {
    ...COOKIE_BASE_OPTIONS,
  });
}

function clearAuthCookies(res, scope = 'all') {
  if (scope === 'admin' || scope === 'all') {
    res.clearCookie(ADMIN_ACCESS_COOKIE, COOKIE_BASE_OPTIONS);
    res.clearCookie(ADMIN_REFRESH_COOKIE, COOKIE_BASE_OPTIONS);
  }
  if (scope === 'client' || scope === 'all') {
    res.clearCookie(CLIENT_ACCESS_COOKIE, COOKIE_BASE_OPTIONS);
    res.clearCookie(CLIENT_REFRESH_COOKIE, COOKIE_BASE_OPTIONS);
  }
  // Always clear legacy shared cookies so stale tokens never linger.
  res.clearCookie('sh_access_token', COOKIE_BASE_OPTIONS);
  res.clearCookie('sh_refresh_token', COOKIE_BASE_OPTIONS);
}

export async function login(req, res, next) {
  try {
    const payload = loginSchema.parse(req.body);
    const result = await authService.loginUser(payload, req);
    setAuthCookies(res, result.accessToken, result.refreshToken, result.user?.actorType);
    return sendSuccess(res, {
      message: 'Login successful.',
      data: result,
    });
  } catch (err) {
    return next(err);
  }
}

export async function refresh(req, res, next) {
  let effectivePortal = null;
  let selectedCookieScope = null;
  try {
    const body = refreshTokenSchema.parse(req.body || {});
    const cookies = parseCookies(req.headers.cookie);

    // --- SESSION SCOPE MISMATCH GUARD ---
    // Determine the calling origin's workspace slug (if any).
    // A branded-shop tab calls from <slug>.localhost:3000 or <slug>.<APP_BASE_DOMAIN>.
    // The root admin/client portal calls from localhost:3000 or the root APP_BASE_DOMAIN.
    // We extract the slug from the Origin header and, after verifying the token,
    // reject the refresh when the session's clientCode does not match.
    const originHeader =
      req.headers['origin'] ||
      req.headers['referer'] ||
      req.headers['x-forwarded-host'] ||
      '';
    const callingSlug = extractSlugFromOrigin(originHeader);
    const headerPortal =
      req.headers['x-auth-portal'] === 'admin' || req.headers['x-auth-portal'] === 'client'
        ? req.headers['x-auth-portal']
        : null;
    effectivePortal = callingSlug ? 'client' : body.portal || headerPortal || null;

    let refreshToken = body.refreshToken;
    if (!refreshToken) {
      if (effectivePortal === 'admin') {
        refreshToken = cookies[ADMIN_REFRESH_COOKIE];
        selectedCookieScope = 'admin';
      } else if (effectivePortal === 'client') {
        refreshToken = cookies[CLIENT_REFRESH_COOKIE];
        selectedCookieScope = 'client';
      } else if (cookies[CLIENT_REFRESH_COOKIE]) {
        refreshToken = cookies[CLIENT_REFRESH_COOKIE];
        selectedCookieScope = 'client';
      } else if (cookies[ADMIN_REFRESH_COOKIE]) {
        refreshToken = cookies[ADMIN_REFRESH_COOKIE];
        selectedCookieScope = 'admin';
      } else {
        refreshToken = cookies.sh_refresh_token;
      }
    }

    if (!refreshToken) {
      throw new AppError('Refresh token is required.', { statusCode: 401, code: 'INVALID_REFRESH_TOKEN' });
    }

    const tokens = await authService.refreshSessionTokens(
      refreshToken,
      req,
      callingSlug,
      effectivePortal
    );
    setAuthCookies(res, tokens.accessToken, tokens.refreshToken, tokens.actorType);
    return sendSuccess(res, {
      message: 'Token refreshed successfully.',
      data: { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken },
    });
  } catch (err) {
    if (
      err?.code === 'INVALID_REFRESH_TOKEN' ||
      err?.code === 'SESSION_REVOKED' ||
      err?.code === 'SESSION_EXPIRED' ||
      err?.code === 'ACCOUNT_INACTIVE'
    ) {
      clearAuthCookies(res, effectivePortal || selectedCookieScope || 'all');
    }
    return next(err);
  }
}

/**
 * Extracts the tenant slug from an Origin or Referer header when the request
 * comes from a branded-shop subdomain (`<slug>.localhost:3000` in dev or
 * `<slug>.<APP_BASE_DOMAIN>` in production). Returns null for root-domain origins.
 */
function extractSlugFromOrigin(originStr) {
  if (!originStr) return null;
  try {
    const url = new URL(originStr.startsWith('http') ? originStr : `http://${originStr}`);
    const host = url.hostname.toLowerCase();

    // Dev: slug.localhost
    const localhostMatch = host.match(/^([a-z0-9][a-z0-9-]*)\.localhost$/);
    if (localhostMatch) return localhostMatch[1];

    // Production: slug.APP_BASE_DOMAIN
    const baseDomain = String(process.env.APP_BASE_DOMAIN || '').trim().toLowerCase();
    if (baseDomain) {
      const prodMatch = host.match(new RegExp(`^([a-z0-9][a-z0-9-]*)\\.${baseDomain.replace(/\./g, '\\.')}$`));
      if (prodMatch) return prodMatch[1];
    }
  } catch {
    // malformed origin — not a subdomain
  }
  return null;
}

export async function logout(req, res, next) {
  const scope = req.auth?.actorType === ACTOR_TYPES.SUPER_ADMIN ? 'admin' : 'client';
  try {
    await authService.logoutSession(req.auth, req);
    clearAuthCookies(res, scope);
    return sendSuccess(res, { message: 'Logged out successfully.' });
  } catch (err) {
    clearAuthCookies(res, scope);
    return next(err);
  }
}

export async function me(req, res, next) {
  try {
    res.set('Cache-Control', 'no-store');
    let limits = null;
    let sidebarConfig = null;
    if (req.auth.clientId) {
      const [limitRes, resolvedSidebar] = await Promise.all([
        query(
          `SELECT max_users, max_devices_per_user, max_whatsapp_accounts, max_monthly_messages, max_monthly_pdfs, max_storage_mb
           FROM client_limits WHERE client_id = $1`,
          [req.auth.clientId]
        ),
        req.auth.role !== USER_ROLES.SUPER_ADMIN
          ? getEffectiveSidebarConfigForClient(req.auth.clientId)
          : Promise.resolve(null),
      ]);
      limits = limitRes.rows[0] || null;
      sidebarConfig = resolvedSidebar;
    }

    return sendSuccess(res, {
      message: 'Current user profile.',
      data: {
        user: {
          ...req.auth,
          ...(sidebarConfig ? { sidebarConfig } : {}),
          requireSendVerification: Boolean(env.requireSendVerification),
        },
        limits,
        requireSendVerification: Boolean(env.requireSendVerification),
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function sessions(req, res, next) {
  try {
    const list = await authService.listMySessions(req.auth);
    return sendSuccess(res, {
      message: 'Active sessions retrieved.',
      data: list,
    });
  } catch (err) {
    return next(err);
  }
}

export async function revokeSession(req, res, next) {
  try {
    await authService.revokeMySession(req.auth, Number(req.params.id), req);
    return sendSuccess(res, { message: 'Session ended successfully.' });
  } catch (err) {
    return next(err);
  }
}
