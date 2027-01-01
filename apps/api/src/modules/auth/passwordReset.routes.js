import { Router } from 'express';
import { z } from 'zod';
import { usernameSchema } from '@social-hub/shared';
import { env } from '../../config/env.js';
import { createRateLimiter } from '../../middlewares/rateLimit.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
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

const forgotPasswordSchema = z
  .object({
    email: z.string().trim().email('Please enter a valid email address'),
    username: usernameSchema,
    clientCode: z.string().trim().max(64).optional().nullable(),
  })
  .strict();

const resetPasswordSchema = z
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
 *     summary: Request a WhatsApp password reset link using email and username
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
    const payload = forgotPasswordSchema.parse(req.body || {});
    const data = await passwordResetService.requestPasswordReset(payload, req);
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
 * /auth/reset-password:
 *   post:
 *     tags: [Auth]
 *     summary: Complete password reset using a single-use WhatsApp reset token
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token, newPassword, confirmPassword]
 *             properties:
 *               token: { type: string }
 *               newPassword: { type: string }
 *               confirmPassword: { type: string }
 *     responses:
 *       200: { description: Password updated successfully }
 *       400: { description: Invalid or expired reset token }
 */
router.post('/reset-password', validate({ body: resetPasswordSchema }), async (req, res, next) => {
  try {
    const payload = resetPasswordSchema.parse(req.body || {});
    const data = await passwordResetService.completePasswordReset(payload, req);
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
