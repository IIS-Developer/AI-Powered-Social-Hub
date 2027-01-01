import { env } from '../../config/env.js';
import { AppError } from '../../utils/appError.js';

let cachedAccessToken = null;
let cachedTokenExpiresAt = 0;

export function resetEmailTokenCacheForTests() {
  cachedAccessToken = null;
  cachedTokenExpiresAt = 0;
}

export function isEmailConfigured(targetEnv = env) {
  if (targetEnv.emailDriver === 'gmail_api') {
    return Boolean(
      targetEnv.gmailClientId &&
        targetEnv.gmailClientSecret &&
        targetEnv.gmailRefreshToken &&
        targetEnv.gmailSender
    );
  }
  return false;
}

function toBase64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function buildRfc822Message({ from, to, subject, text }) {
  const encodedSubject = `=?UTF-8?B?${Buffer.from(String(subject), 'utf8').toString('base64')}?=`;
  const encodedBody = Buffer.from(String(text), 'utf8').toString('base64');
  return [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${encodedSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    encodedBody,
  ].join('\r\n');
}

async function fetchWithTimeout(url, options, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getGmailAccessToken(fetchImpl = fetch, targetEnv = env) {
  if (cachedAccessToken && Date.now() < cachedTokenExpiresAt - 60_000) {
    return cachedAccessToken;
  }

  const body = new URLSearchParams({
    client_id: targetEnv.gmailClientId,
    client_secret: targetEnv.gmailClientSecret,
    refresh_token: targetEnv.gmailRefreshToken,
    grant_type: 'refresh_token',
  });

  let resp = await fetchWithTimeout(
    'https://oauth2.googleapis.com/token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    },
    fetchImpl
  );
  if (resp.status >= 500) {
    resp = await fetchWithTimeout(
      'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      fetchImpl
    );
  }

  if (!resp.ok) {
    throw new AppError('Email verification is temporarily unavailable.', {
      statusCode: 503,
      code: 'EMAIL_UNAVAILABLE',
    });
  }
  const data = await resp.json();
  if (!data?.access_token) {
    throw new AppError('Email verification is temporarily unavailable.', {
      statusCode: 503,
      code: 'EMAIL_UNAVAILABLE',
    });
  }
  cachedAccessToken = data.access_token;
  cachedTokenExpiresAt = Date.now() + Number(data.expires_in || 3600) * 1000;
  return cachedAccessToken;
}

export async function sendEmailMessage(
  { toEmail, subject, text },
  { fetchImpl = fetch, targetEnv = env } = {}
) {
  if (!isEmailConfigured(targetEnv)) {
    throw new AppError('Email verification is not configured.', {
      statusCode: 503,
      code: 'EMAIL_UNAVAILABLE',
    });
  }

  const accessToken = await getGmailAccessToken(fetchImpl, targetEnv);
  const raw = toBase64Url(
    buildRfc822Message({
      from: targetEnv.gmailSender,
      to: toEmail,
      subject,
      text,
    })
  );

  const sendOnce = () =>
    fetchWithTimeout(
      'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw }),
      },
      fetchImpl
    );

  let resp = await sendOnce();
  if (resp.status >= 500) {
    resp = await sendOnce();
  }

  if (!resp.ok) {
    throw new AppError('Email verification is temporarily unavailable.', {
      statusCode: 503,
      code: 'EMAIL_UNAVAILABLE',
    });
  }
  return { ok: true };
}

export async function sendOtpEmail({ toEmail, workspaceName, otpCode }, deps = {}) {
  const ttlMinutes = Math.max(1, Math.round((deps.targetEnv?.otpTtlSeconds || env.otpTtlSeconds) / 60));
  const text = [
    `Workspace: ${workspaceName || 'Social Hub'}`,
    `Your verification code is: ${otpCode}`,
    `This code is valid for ${ttlMinutes} minutes.`,
    'If you did not request this, ignore this message.',
  ].join('\n\n');

  return sendEmailMessage(
    {
      toEmail,
      subject: 'Your Social Hub verification code',
      text,
    },
    deps
  );
}

export async function sendPasswordChangedEmail({ toEmail, workspaceName }, deps = {}) {
  const text = [
    `Workspace: ${workspaceName || 'Social Hub'}`,
    'Your password was changed. If this was not you, contact your workspace admin.',
  ].join('\n\n');

  return sendEmailMessage(
    {
      toEmail,
      subject: 'Your Social Hub password was changed',
      text,
    },
    deps
  );
}
