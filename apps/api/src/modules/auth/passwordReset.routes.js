import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import * as passwordResetService from './passwordReset.service.js';

const isSecureCookieEnv = env.nodeEnv === 'production' || Boolean(process.env.VERCEL);
const COOKIE_BASE_OPTIONS = {
  httpOnly: true,
  sameSite: isSecureCookieEnv ? 'none' : 'lax',
  secure: isSecureCookieEnv,
  path: '/',
};

const router = Router();

const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  mobile: z.string().trim().min(1, 'Mobile number is required'),
  clientCode: z.string().trim().max(64).optional().nullable(),
});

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
 *     summary: Request a WhatsApp password reset link for a client user
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, mobile]
 *             properties:
 *               email: { type: string, example: "user@company.com" }
 *               mobile: { type: string, example: "919876543210" }
 *               clientCode: { type: string, nullable: true }
 *     responses:
 *       200: { description: Generic acceptance message }
 *       400: { description: Invalid phone number }
 *       409: { description: Multiple workspaces match this phone number }
 */
router.post('/forgot-password', async (req, res, next) => {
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
router.post('/reset-password', async (req, res, next) => {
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
