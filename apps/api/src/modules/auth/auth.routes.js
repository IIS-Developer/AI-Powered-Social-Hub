import { Router } from 'express';
import { z } from 'zod';
import { idParamSchema, loginSchema } from '@social-hub/shared';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { createRateLimiter } from '../../middlewares/rateLimit.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import * as authController from './auth.controller.js';

const router = Router();
const refreshBodySchema = z.object({ refreshToken: z.string().min(1).optional() }).passthrough();

const loginLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 30,
  message: 'Too many login attempts. Please wait a few minutes and try again.',
  keyGenerator: (req) => `${req.ip || 'unknown'}:${String(req.body?.email || '').trim().toLowerCase()}`,
});

const refreshLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 60,
  message: 'Too many session refresh requests. Please try again shortly.',
});

/**
 * @openapi
 * /auth/login:
 *   post:
 *     tags: [Auth]
 *     summary: Login as Super Admin, Client Admin, or Client Staff
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email: { type: string, example: "admin@election-demo.local" }
 *               password: { type: string, example: "Client@12345" }
 *               clientCode: { type: string, example: "election-demo" }
 *               deviceName: { type: string, example: "Chrome Windows" }
 *     responses:
 *       200:
 *         description: Access + Refresh tokens and user permissions
 */
router.post('/login', loginLimiter, validate({ body: loginSchema }), authController.login);

/**
 * @openapi
 * /auth/refresh:
 *   post:
 *     tags: [Auth]
 *     summary: Refresh access and refresh tokens
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [refreshToken]
 *             properties:
 *               refreshToken: { type: string }
 *     responses:
 *       200:
 *         description: Rotated JWT tokens
 */
router.post('/refresh', refreshLimiter, validate({ body: refreshBodySchema }), authController.refresh);

/**
 * @openapi
 * /auth/logout:
 *   post:
 *     tags: [Auth]
 *     summary: Logout and revoke current device session
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Logged out
 */
router.post('/logout', authenticate, validate({ noInput: true }), authController.logout);

/**
 * @openapi
 * /auth/me:
 *   get:
 *     tags: [Auth]
 *     summary: Get current authenticated user, tenant context, modules, and limits
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Authenticated user context
 */
router.get('/me', authenticate, validate({ noInput: true }), authController.me);

/**
 * @openapi
 * /auth/sessions:
 *   get:
 *     tags: [Auth]
 *     summary: List active login sessions for the current user
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: List of active device sessions
 */
router.get('/sessions', authenticate, validate({ noInput: true }), authController.sessions);

/**
 * @openapi
 * /auth/sessions/{id}:
 *   delete:
 *     tags: [Auth]
 *     summary: End a specific active session owned by the current user
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Session terminated
 */
router.delete('/sessions/:id', authenticate, validate({ params: idParamSchema }), authController.revokeSession);

export default router;
