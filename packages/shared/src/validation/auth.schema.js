import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  clientCode: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]+$/, 'Workspace code may only contain lowercase letters, numbers, and hyphens')
    .min(2, 'Workspace code must be at least 2 characters')
    .max(64)
    .optional()
    .or(z.literal('')),
  deviceName: z.string().trim().max(120).optional(),
  deviceFingerprint: z.string().trim().max(200).optional(),
  replaceOldest: z.boolean().optional(),
  portal: z.enum(['admin', 'client']).optional(),
});

export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(10, 'Refresh token is required').optional(),
  portal: z.enum(['admin', 'client']).optional(),
});
