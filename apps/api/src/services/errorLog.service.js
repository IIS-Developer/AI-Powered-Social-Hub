import crypto from 'node:crypto';
import { query } from '../config/db.js';

const SENSITIVE_KEY_RE = /(password|token|cookie|authorization|secret|apikey|api_key|refreshtoken|encryption_key|jwt|session)/i;
const VALID_TYPES = new Set(['frontend', 'backend', 'worker', 'whatsapp', 'database']);
const VALID_SEVERITIES = new Set(['warning', 'error', 'critical']);
const throttleCache = new Map();
const THROTTLE_MS = 30_000;

export function sanitizeErrorString(raw, maxLen = 2000) {
  if (!raw) return '';
  let s = String(raw);
  s = s.replace(/\?[^\s"'`<>)}\]]+/g, '');
  s = s.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');
  s = s.replace(/\b(password|secret|verificationToken|x-send-verify-token|token|api_?key)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]');
  s = s.replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[REDACTED_TOKEN]');
  return s.trim().slice(0, maxLen);
}

export function redactMetadata(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 5) return '[TRUNCATED]';
  if (typeof value === 'string') return sanitizeErrorString(value, 500);
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 25).map((item) => redactMetadata(item, depth + 1));

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactMetadata(v, depth + 1);
    }
  }
  return out;
}

export function makeErrorId(seedId = null) {
  if (seedId && /^ERR-[A-Z0-9]{4,16}$/i.test(String(seedId).trim())) {
    return String(seedId).trim().toUpperCase();
  }
  if (seedId && /^[a-z0-9]{4,12}$/i.test(String(seedId).trim())) {
    return `ERR-${String(seedId).trim().toUpperCase()}`;
  }
  return `ERR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function shouldThrottle(errorType, errorName, message) {
  if (errorType !== 'worker' && errorType !== 'whatsapp') return false;
  const now = Date.now();
  if (throttleCache.size > 500) {
    for (const [k, ts] of throttleCache.entries()) {
      if (now - ts > THROTTLE_MS) throttleCache.delete(k);
    }
  }
  const key = `${errorType}|${errorName}|${String(message || '').slice(0, 120)}`;
  const prev = throttleCache.get(key);
  if (prev && now - prev < THROTTLE_MS) {
    return true;
  }
  throttleCache.set(key, now);
  return false;
}

/**
 * Fire-and-forget DB error logger. Never throws recursively.
 */
export async function recordErrorLog(payload = {}) {
  try {
    if (process.env.NODE_ENV === 'test' && !payload.forceInTest) {
      return makeErrorId(payload.errorId);
    }

    const errorType = VALID_TYPES.has(payload.errorType) ? payload.errorType : 'backend';
    const severity = VALID_SEVERITIES.has(payload.severity) ? payload.severity : 'error';
    const errorName = sanitizeErrorString(payload.errorName || 'Error', 120) || 'Error';
    const message = sanitizeErrorString(payload.message || 'Unexpected error', 2000) || 'Unexpected error';

    if (shouldThrottle(errorType, errorName, message)) {
      return null;
    }

    const errorId = makeErrorId(payload.errorId);
    const stackTrace = payload.stackTrace ? sanitizeErrorString(payload.stackTrace, 8000) : null;
    const sourcePath = payload.sourcePath ? sanitizeErrorString(payload.sourcePath, 255) : null;
    const httpStatus = Number.isInteger(Number(payload.httpStatus)) ? Number(payload.httpStatus) : null;

    const actorRole = payload.actorRole ? sanitizeErrorString(payload.actorRole, 32) : null;
    const actorId = payload.actorId ? Number(payload.actorId) : null;
    let actorName = payload.actorName ? sanitizeErrorString(payload.actorName, 120) : null;
    let actorEmail = payload.actorEmail ? sanitizeErrorString(payload.actorEmail, 160) : null;
    const clientId = payload.clientId ? Number(payload.clientId) : null;
    let clientName = payload.clientName ? sanitizeErrorString(payload.clientName, 160) : null;

    if (actorId && (!actorName || !actorEmail)) {
      if (actorRole === 'super_admin' || actorRole === 'system_admin') {
        const aRes = await query(`SELECT full_name, email FROM system_admins WHERE id = $1 LIMIT 1`, [actorId]).catch(() => null);
        if (aRes?.rows?.[0]) {
          actorName = actorName || aRes.rows[0].full_name;
          actorEmail = actorEmail || aRes.rows[0].email;
        }
      } else {
        const uRes = await query(`SELECT full_name, email FROM client_users WHERE id = $1 LIMIT 1`, [actorId]).catch(() => null);
        if (uRes?.rows?.[0]) {
          actorName = actorName || uRes.rows[0].full_name;
          actorEmail = actorEmail || uRes.rows[0].email;
        }
      }
    }

    if (clientId && !clientName) {
      const cRes = await query(`SELECT name FROM clients WHERE id = $1 LIMIT 1`, [clientId]).catch(() => null);
      if (cRes?.rows?.[0]) {
        clientName = cRes.rows[0].name;
      }
    }

    const safeMeta = redactMetadata(payload.metadata || {});

    await query(
      `INSERT INTO error_logs (
         error_id, error_name, error_type, severity, message, stack_trace,
         source_path, http_status, actor_role, actor_id, actor_name, actor_email,
         client_id, client_name, metadata
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb)
       ON CONFLICT (error_id) DO NOTHING`,
      [
        errorId,
        errorName,
        errorType,
        severity,
        message,
        stackTrace,
        sourcePath,
        httpStatus,
        actorRole,
        actorId,
        actorName,
        actorEmail,
        clientId,
        clientName,
        JSON.stringify(safeMeta),
      ]
    );
    return errorId;
  } catch {
    return null;
  }
}
