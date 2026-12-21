import crypto from 'node:crypto';

const SAFE_REQUEST_ID_RE = /^[\w-]{1,64}$/;

/**
 * Assigns a safe correlation requestId to every incoming request.
 * Accepts an incoming X-Request-Id only if it matches /^[\w-]{1,64}$/,
 * otherwise generates an 8-char random hex id.
 */
export function requestIdMiddleware(req, res, next) {
  const incoming = req.headers?.['x-request-id'];
  const candidate = typeof incoming === 'string' ? incoming.trim() : '';
  const id = SAFE_REQUEST_ID_RE.test(candidate) ? candidate : crypto.randomBytes(4).toString('hex');

  req.requestId = id;
  res.locals.requestId = id;
  res.setHeader('X-Request-Id', id);
  return next();
}
