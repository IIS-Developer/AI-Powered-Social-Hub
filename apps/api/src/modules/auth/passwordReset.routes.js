import { Router } from 'express';
import { z } from 'zod';
import { passwordSchema, usernameSchema } from '@social-hub/shared';
import { env } from '../../config/env.js';
import { createRateLimiter } from '../../middlewares/rateLimit.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { hashToken } from '../../utils/jwt.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import * as passwordResetService from './passwordReset.service.js';

const router = Router();

const isSecureCookieEnv = env.nodeEnv === 'production' || Boolean(process.env.VERCEL);
const COOKIE_BASE_OPTIONS = {
  httpOnly: true,
  sameSite: isSecureCookieEnv ? 'none' : 'lax',
  secure: isSecureCookieEnv,
  path: '/',
};

const forgotPasswordLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  message: 'Too many password reset requests. Please try again shortly.',
});

const resetEndpointLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 30,
  message: 'Too many reset verification attempts. Please wait a moment.',
  keyGenerator: (req) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const tok = req.body?.token ? hashToken(String(req.body.token)).slice(0, 16) : 'notok';
    return `${ip}:${tok}`;
  },
});

const forgotPasswordSchema = z
  .object({
    email: z.string().trim().email('Please enter a valid email address'),
    username: usernameSchema,
    clientCode: z.string().trim().max(64).optional().nullable(),
  })
  .strict();

const validateTokenSchema = z.object({
  token: z.string().trim().min(16, 'Reset token is required').max(256),
});

const requestOtpSchema = z.object({
  token: z.string().trim().min(16, 'Reset token is required').max(256),
  channel: z.enum(['whatsapp', 'email']),
});

const confirmResetSchema = z
  .object({
    token: z.string().trim().min(16, 'Reset token is required').max(256),
    otp: z.string().trim().regex(/^\d{6}$/, 'Verification code must be 6 digits'),
    newPassword: passwordSchema,
    confirmPassword: z.string().min(1, 'Confirm password is required').max(128),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

const legacyResetPasswordSchema = z
  .object({
    token: z.string().trim().min(16, 'Reset token is required'),
    newPassword: z.string().min(6, 'Password must be at least 6 characters').max(128),
    confirmPassword: z.string().min(6, 'Confirm password is required').max(128),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

/**
 * @openapi
 * /auth/forgot-password:
 *   post:
 *     tags: [Auth]
 *     summary: Request a WhatsApp one-time password reset link using email and username
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, username]
 *             additionalProperties: false
 *             properties:
 *               email: { type: string, example: "user@company.com" }
 *               username: { type: string, example: "karan.patel" }
 *               clientCode: { type: string, nullable: true }
 *     responses:
 *       200: { description: Neutral acceptance message }
 *       400: { description: Invalid email, username, or disallowed fields }
 *       429: { description: Rate limit exceeded }
 */
router.post('/forgot-password', forgotPasswordLimiter, validate({ body: forgotPasswordSchema }), async (req, res, next) => {
  try {
    const data = await passwordResetService.requestPasswordReset(req.body, req);
    return sendSuccess(res, {
      message: data.message,
      data,
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /auth/reset-password/validate:
 *   post:
 *     tags: [Auth]
 *     summary: Validate a one-time reset token and inspect available OTP channels
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token]
 *             properties:
 *               token: { type: string }
 *     responses:
 *       200: { description: Token state and available channels }
 *       429: { description: Rate limit exceeded }
 */
router.post('/reset-password/validate', resetEndpointLimiter, validate({ body: validateTokenSchema }), async (req, res, next) => {
  try {
    const data = await passwordResetService.validateResetToken(req.body, req);
    return sendSuccess(res, {
      message: 'Reset link checked.',
      data,
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /auth/reset-password/request-otp:
 *   post:
 *     tags: [Auth]
 *     summary: Generate and send a 6-digit OTP via WhatsApp or Email for a valid reset link
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token, channel]
 *             properties:
 *               token: { type: string }
 *               channel: { type: string, enum: [whatsapp, email] }
 *     responses:
 *       200: { description: OTP sent }
 *       403: { description: LINK_LOCKED or ACCOUNT_INACTIVE }
 *       404: { description: LINK_INVALID }
 *       409: { description: LINK_USED or LINK_SUPERSEDED }
 *       429: { description: OTP_COOLDOWN or OTP_LIMIT_REACHED }
 *       503: { description: WHATSAPP_UNAVAILABLE or EMAIL_UNAVAILABLE }
 */
router.post('/reset-password/request-otp', resetEndpointLimiter, validate({ body: requestOtpSchema }), async (req, res, next) => {
  try {
    const data = await passwordResetService.requestResetOtp(req.body, req);
    return sendSuccess(res, {
      message: `Verification code sent via ${data.channel}.`,
      data,
    });
  } catch (err) {
    if (err?.code === 'OTP_COOLDOWN' && err?.details?.retryAfterSeconds) {
      res.setHeader('Retry-After', String(err.details.retryAfterSeconds));
    }
    return next(err);
  }
});

/**
 * @openapi
 * /auth/reset-password/confirm:
 *   post:
 *     tags: [Auth]
 *     summary: Verify 6-digit OTP and complete password reset in a single transaction
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token, otp, newPassword, confirmPassword]
 *             properties:
 *               token: { type: string }
 *               otp: { type: string, example: "123456" }
 *               newPassword: { type: string }
 *               confirmPassword: { type: string }
 *     responses:
 *       200: { description: Password updated and all sessions revoked }
 *       400: { description: OTP_INVALID, OTP_EXPIRED, OTP_LOCKED, or password policy error }
 *       403: { description: LINK_LOCKED or ACCOUNT_INACTIVE }
 *       409: { description: LINK_USED or LINK_SUPERSEDED }
 */
router.post('/reset-password/confirm', resetEndpointLimiter, validate({ body: confirmResetSchema }), async (req, res, next) => {
  try {
    const data = await passwordResetService.confirmPasswordResetWithOtp(req.body, req);
    res.clearCookie('sh_client_access_token', COOKIE_BASE_OPTIONS);
    res.clearCookie('sh_client_refresh_token', COOKIE_BASE_OPTIONS);
    res.clearCookie('sh_access_token', COOKIE_BASE_OPTIONS);
    res.clearCookie('sh_refresh_token', COOKIE_BASE_OPTIONS);
    return sendSuccess(res, {
      message: 'Your password has been updated. Please sign in with your new password.',
      data,
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * @openapi
 * /auth/reset-password:
 *   post:
 *     tags: [Auth]
 *     summary: Legacy reset-password endpoint (returns 400 OTP_REQUIRED when RESET_OTP_REQUIRED=true)
 *     responses:
 *       400: { description: OTP_REQUIRED }
 */
router.post('/reset-password', validate({ body: legacyResetPasswordSchema }), async (req, res, next) => {
  try {
    const data = await passwordResetService.completePasswordReset(req.body, req);
    res.clearCookie('sh_client_access_token', COOKIE_BASE_OPTIONS);
    res.clearCookie('sh_client_refresh_token', COOKIE_BASE_OPTIONS);
    res.clearCookie('sh_access_token', COOKIE_BASE_OPTIONS);
    res.clearCookie('sh_refresh_token', COOKIE_BASE_OPTIONS);
    return sendSuccess(res, {
      message: 'Your password has been updated. Please sign in with your new password.',
      data,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
