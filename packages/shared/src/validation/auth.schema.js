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

export const RESERVED_USERNAMES = Object.freeze([
  'admin',
  'superadmin',
  'root',
  'support',
  'system',
  'api',
  'login',
  'settings',
  'null',
  'undefined',
  'socialhub',
]);

const RESERVED_USERNAME_SET = new Set(RESERVED_USERNAMES);

export function normalizeUsername(raw) {
  return String(raw ?? '').trim().toLowerCase();
}

export function validateUsernameFormat(raw) {
  const value = normalizeUsername(raw);
  if (value.length < 3 || value.length > 30) {
    return 'Username must be between 3 and 30 characters.';
  }
  if (!/^[a-z0-9._-]+$/.test(value)) {
    return 'Username may only contain lowercase letters, digits, dots, underscores, and hyphens.';
  }
  if (!/^[a-z0-9]/.test(value) || !/[a-z0-9]$/.test(value)) {
    return 'Username must start and end with a letter or digit.';
  }
  if (/[._-]{2}/.test(value)) {
    return 'Username cannot contain consecutive dots, underscores, or hyphens.';
  }
  if (RESERVED_USERNAME_SET.has(value)) {
    return 'This username is reserved. Please choose another.';
  }
  return null;
}

export const usernameSchema = z
  .string({ required_error: 'Username is required' })
  .transform((val) => normalizeUsername(val))
  .superRefine((val, ctx) => {
    const err = validateUsernameFormat(val);
    if (err) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err,
      });
    }
  });

export function suggestUsernameFromEmail(email) {
  const local = String(email ?? '').split('@')[0].trim().toLowerCase();
  let clean = local
    .replace(/[^a-z0-9._-]+/g, '.')
    .replace(/[._-]{2,}/g, '.')
    .replace(/^[._-]+|[._-]+$/g, '');

  if (clean.length > 30) {
    clean = clean.slice(0, 30).replace(/[._-]+$/g, '');
  }
  if (!clean) {
    clean = 'user';
  }
  while (clean.length < 3) {
    clean += '0';
  }
  if (RESERVED_USERNAME_SET.has(clean)) {
    clean = `${clean.slice(0, 29)}1`;
  }
  return clean;
}
