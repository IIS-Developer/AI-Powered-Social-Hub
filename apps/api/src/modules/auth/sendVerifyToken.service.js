import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';

export const SEND_VERIFY_TTL_SECONDS = 120;
export const SEND_VERIFY_AUDIENCE = 'social-hub:send-verify';
export const SEND_VERIFY_ISSUER = 'social-hub-api';

export const CAMPAIGN_SEND_PURPOSES = [
  'campaign_send',
  'campaign_from_excel',
  'campaign_retry',
  'campaign_resume',
  'campaign_schedule',
  'campaign_reschedule',
];

export const PDF_SEND_PURPOSES = [
  'pdf_delivery_send',
  'pdf_delivery_retry',
  'pdf_delivery_reschedule',
];

export const SEND_VERIFY_PURPOSES = [
  ...CAMPAIGN_SEND_PURPOSES,
  ...PDF_SEND_PURPOSES,
];

function getSendVerifySigningSecret() {
  if (env.sendVerifySecret && env.sendVerifySecret.trim().length > 0) {
    return env.sendVerifySecret.trim();
  }
  return crypto
    .createHmac('sha256', env.jwtAccessSecret)
    .update('social-hub:send-verify:v1')
    .digest('hex');
}

export function signSendVerifyToken({
  sub,
  actorType,
  clientId = null,
  sessionId,
  whatsappAccountId,
  purpose,
  targetId = null,
  targetScope = null,
}) {
  const jti = crypto.randomUUID();
  const token = jwt.sign(
    {
      sub: Number(sub),
      actorType,
      clientId: clientId !== null && clientId !== undefined ? Number(clientId) : null,
      sessionId: Number(sessionId),
      whatsappAccountId: Number(whatsappAccountId),
      purpose,
      targetId: targetId !== null && targetId !== undefined ? Number(targetId) : null,
      targetScope: targetScope || null,
    },
    getSendVerifySigningSecret(),
    {
      algorithm: 'HS256',
      expiresIn: SEND_VERIFY_TTL_SECONDS,
      audience: SEND_VERIFY_AUDIENCE,
      issuer: SEND_VERIFY_ISSUER,
      jwtid: jti,
    }
  );
  return {
    token,
    jti,
    expiresInSeconds: SEND_VERIFY_TTL_SECONDS,
  };
}

export function verifySendVerifyToken(token) {
  return jwt.verify(String(token || ''), getSendVerifySigningSecret(), {
    algorithms: ['HS256'],
    audience: SEND_VERIFY_AUDIENCE,
    issuer: SEND_VERIFY_ISSUER,
  });
}
