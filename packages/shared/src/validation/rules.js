import { z } from 'zod';
import { usernameSchema } from './auth.schema.js';

export const RESERVED_SLUGS = new Set([
  'admin',
  'superadmin',
  'super-admin',
  'root',
  'support',
  'system',
  'api',
  'login',
  'logout',
  'register',
  'settings',
  'shop',
  'public',
  'health',
  'null',
  'undefined',
  'socialhub',
  'social-hub',
]);

export const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  'qwerty123',
  'admin123',
  'welcome1',
  'letmein1',
  'iloveyou1',
  'abc12345',
  'pass1234',
]);

const WINDOWS_RESERVED_FILENAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const CONTROL_CHARS_SINGLE_LINE = /[\u0000-\u001F\u007F]/;
const CONTROL_CHARS_MULTILINE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const HTML_TAG_PATTERN = /<\/?[a-z][^>]*>/i;

export function hasControlChars(value, { allowNewlines = false } = {}) {
  const s = String(value ?? '');
  return allowNewlines ? CONTROL_CHARS_MULTILINE.test(s) : CONTROL_CHARS_SINGLE_LINE.test(s);
}

export function hasHtmlTags(value) {
  return HTML_TAG_PATTERN.test(String(value ?? ''));
}

export function escapeIlikeWildcards(value) {
  return String(value ?? '').replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function normalizeMobile(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

export const emailSchema = z
  .string({ required_error: 'Email address is required.' })
  .transform((v) => v.trim().toLowerCase())
  .refine((v) => v.length > 0, 'Email address is required.')
  .refine((v) => v.length <= 255, 'Email address must be 255 characters or fewer.')
  .refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Please enter a valid email address.');

export const mobileSchema = z
  .string({ required_error: 'Mobile number is required.' })
  .transform((v) => normalizeMobile(v))
  .refine((v) => v.length >= 10 && v.length <= 15, 'Mobile number must be 10 to 15 digits.')
  .refine((v) => /^\d{10,15}$/.test(v), 'Mobile number must contain digits only.');

export function textSchema(min = 1, max = 255, label = 'Value', { blockHtml = false } = {}) {
  return z
    .string({ required_error: `${label} is required.` })
    .transform((v) => v.trim())
    .refine((v) => !hasControlChars(v), `${label} contains invalid control characters.`)
    .refine((v) => !blockHtml || !hasHtmlTags(v), `${label} cannot contain HTML tags.`)
    .refine((v) => v.length >= min, min === 1 ? `${label} is required.` : `${label} must be at least ${min} characters.`)
    .refine((v) => v.length <= max, `${label} must be ${max} characters or fewer.`);
}

export function longTextSchema(min = 0, max = 5000, label = 'Text', { blockHtml = false } = {}) {
  return z
    .string({ required_error: `${label} is required.` })
    .transform((v) => v.trim())
    .refine((v) => !hasControlChars(v, { allowNewlines: true }), `${label} contains invalid control characters.`)
    .refine((v) => !blockHtml || !hasHtmlTags(v), `${label} cannot contain HTML tags.`)
    .refine((v) => v.length >= min, min <= 1 ? `${label} is required.` : `${label} must be at least ${min} characters.`)
    .refine((v) => v.length <= max, `${label} must be ${max} characters or fewer.`);
}

export const personNameSchema = textSchema(1, 120, 'Full name', { blockHtml: true });
export const organizationNameSchema = textSchema(2, 150, 'Organization name', { blockHtml: true });

export const slugSchema = z
  .string({ required_error: 'Slug is required.' })
  .transform((v) => v.trim().toLowerCase())
  .refine((v) => v.length >= 2 && v.length <= 64, 'Slug must be 2 to 64 characters.')
  .refine((v) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v), 'Slug may only contain lowercase letters, numbers, and single hyphens.')
  .refine((v) => !RESERVED_SLUGS.has(v), 'This slug is reserved. Please choose another.');

export const passwordSchema = z
  .string({ required_error: 'Password is required.' })
  .refine((v) => v.length >= 8 && v.length <= 72, 'Password must be 8 to 72 characters.')
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), 'Password must include at least one letter and one number.')
  .refine((v) => !COMMON_PASSWORDS.has(v.toLowerCase()), 'This password is too common. Please choose a stronger password.');

export function checkPasswordNotIdentical(password, { email, username } = {}) {
  const p = String(password || '').trim().toLowerCase();
  if (!p) return null;
  if (email && p === String(email).trim().toLowerCase()) {
    return 'Password cannot be the same as your email address.';
  }
  if (username && p === String(username).trim().toLowerCase()) {
    return 'Password cannot be the same as your username.';
  }
  return null;
}

export function multilineMessageSchema(max = 4096, label = 'Message') {
  return longTextSchema(1, max, label, { blockHtml: false });
}

export function analyzePlaceholders(text) {
  const s = String(text ?? '');
  const tags = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '{') {
      const closeIdx = s.indexOf('}', i + 1);
      if (closeIdx === -1) {
        return { balanced: false, error: 'Unclosed "{" placeholder.', tags };
      }
      const inner = s.slice(i + 1, closeIdx);
      if (!inner || inner.includes('{')) {
        return { balanced: false, error: 'Malformed "{}" placeholder.', tags };
      }
      if (!/^[a-zA-Z0-9_.-]+$/.test(inner)) {
        return { balanced: false, error: `Invalid placeholder "{${inner}}".`, tags };
      }
      tags.push(inner);
      i = closeIdx + 1;
    } else if (ch === '}') {
      return { balanced: false, error: 'Unexpected "}" without matching "{".', tags };
    } else {
      i += 1;
    }
  }
  return { balanced: true, error: null, tags };
}

export function placeholderTextSchema({ max = 4096, knownTags = null, label = 'Template text' } = {}) {
  return longTextSchema(1, max, label).superRefine((val, ctx) => {
    const res = analyzePlaceholders(val);
    if (!res.balanced) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: res.error });
      return;
    }
    if (Array.isArray(knownTags) && knownTags.length > 0) {
      const allowed = new Set(knownTags.map((t) => String(t).toLowerCase()));
      const unknown = res.tags.filter((t) => !allowed.has(t.toLowerCase()));
      if (unknown.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Unknown placeholder(s): ${unknown.map((t) => `{${t}}`).join(', ')}`,
        });
      }
    }
  });
}

export function integerRangeSchema(min, max, label = 'Value') {
  return z.coerce
    .number({ invalid_type_error: `${label} must be a number.` })
    .int(`${label} must be a whole number.`)
    .min(min, `${label} must be at least ${min}.`)
    .max(max, `${label} must be at most ${max}.`);
}

export const percentageSchema = z.coerce
  .number({ invalid_type_error: 'Percentage must be a number.' })
  .min(0, 'Percentage must be between 0 and 100.')
  .max(100, 'Percentage must be between 0 and 100.');

export const ratioSchema = z.coerce
  .number({ invalid_type_error: 'Ratio must be a number.' })
  .min(0, 'Value must be between 0 and 1.')
  .max(1, 'Value must be between 0 and 1.');

export const positiveIdSchema = z.coerce
  .number({ invalid_type_error: 'ID must be a positive integer.' })
  .int('ID must be a positive integer.')
  .min(1, 'ID must be a positive integer.');

export function enumOf(values, label = 'Value') {
  const allowed = [...values];
  return z.enum(/** @type {[string, ...string[]]} */ (allowed), {
    errorMap: () => ({ message: `${label} must be one of: ${allowed.join(', ')}.` }),
  });
}

export const urlSchema = z
  .string({ required_error: 'URL is required.' })
  .transform((v) => v.trim())
  .refine((v) => v.length > 0 && v.length <= 2048, 'URL must be 1 to 2048 characters.')
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'URL must start with http:// or https://.');

export const dateSchema = z
  .string({ required_error: 'Date is required.' })
  .transform((v) => v.trim())
  .refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v), 'Date must be in YYYY-MM-DD format.')
  .refine((v) => {
    const [y, m, d] = v.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }, 'Please enter a valid calendar date.');

export const dateRangeSchema = z
  .object({
    startDate: dateSchema.optional(),
    endDate: dateSchema.optional(),
  })
  .refine(
    (d) => !d.startDate || !d.endDate || d.endDate >= d.startDate,
    { message: 'End date must be on or after start date.', path: ['endDate'] }
  );

export function futureDateTimeSchema({ minLeadMs = 60_000, maxHorizonDays = 365 } = {}) {
  return z
    .string({ required_error: 'Scheduled date/time is required.' })
    .transform((v) => v.trim())
    .refine((v) => !Number.isNaN(Date.parse(v)), 'Please enter a valid date and time.')
    .refine((v) => Date.parse(v) >= Date.now() + minLeadMs, 'Scheduled time must be in the future.')
    .refine(
      (v) => Date.parse(v) <= Date.now() + maxHorizonDays * 86_400_000,
      `Scheduled time cannot be more than ${maxHorizonDays} days in the future.`
    );
}

export const semverSchema = z
  .string({ required_error: 'Version is required.' })
  .transform((v) => v.trim())
  .refine(
    (v) => /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(v),
    'Version must follow semantic versioning (e.g. 1.4.0).'
  );

export const hexColorSchema = z
  .string({ required_error: 'Color is required.' })
  .transform((v) => v.trim())
  .refine((v) => /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/.test(v), 'Color must be a valid hex code (e.g. #1F2937).');

export const cssSizeSchema = z
  .string({ required_error: 'Size is required.' })
  .transform((v) => v.trim())
  .refine(
    (v) => /^(auto|0|\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw))$/.test(v),
    'Size must be a valid CSS length (e.g. 14px, 1.5rem, 100%).'
  );

export const filenameSchema = z
  .string({ required_error: 'Filename is required.' })
  .transform((v) => v.trim())
  .refine((v) => v.length >= 1 && v.length <= 180, 'Filename must be 1 to 180 characters.')
  .refine((v) => !hasControlChars(v), 'Filename contains invalid characters.')
  .refine((v) => !/[\\/:*?"<>|]/.test(v) && !v.includes('..'), 'Filename cannot contain slashes or special path characters.')
  .refine((v) => !WINDOWS_RESERVED_FILENAMES.test(v), 'Filename uses a reserved system name.');

export function filenamePatternSchema(knownTags = null) {
  return z
    .string({ required_error: 'Filename pattern is required.' })
    .transform((v) => v.trim())
    .refine((v) => v.length >= 1 && v.length <= 180, 'Filename pattern must be 1 to 180 characters.')
    .refine((v) => !hasControlChars(v), 'Filename pattern contains invalid control characters.')
    .refine((v) => !/[\\/:*?"<>|]/.test(v) && !v.includes('..'), 'Filename pattern cannot contain slashes or path traversal.')
    .superRefine((val, ctx) => {
      const res = analyzePlaceholders(val);
      if (!res.balanced) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: res.error });
        return;
      }
      if (Array.isArray(knownTags) && knownTags.length > 0) {
        const allowed = new Set(knownTags.map((t) => String(t).toLowerCase()));
        const unknown = res.tags.filter((t) => !allowed.has(t.toLowerCase()));
        if (unknown.length > 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Unknown filename tag(s): ${unknown.map((t) => `{${t}}`).join(', ')}`,
          });
        }
      }
    });
}

export const fieldKeySchema = z
  .string({ required_error: 'Field key is required.' })
  .transform((v) => v.trim().toLowerCase())
  .refine(
    (v) => /^[a-z][a-z0-9_]{1,49}$/.test(v),
    'Field key must start with a letter and use 2 to 50 lowercase letters, digits, or underscores.'
  );

export const searchQuerySchema = z
  .string()
  .optional()
  .transform((v) => (typeof v === 'string' ? v.trim() : ''))
  .refine((v) => !hasControlChars(v), 'Search query contains invalid characters.')
  .refine((v) => v.length <= 100, 'Search query must be 100 characters or fewer.');

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1, 'Page must be at least 1.').default(1),
  pageSize: z.coerce.number().int().min(1, 'Page size must be at least 1.').max(100, 'Page size cannot exceed 100.').default(20),
});

export function sortBySchema(allowedFields, defaultField) {
  const allowed = new Set(allowedFields);
  return z
    .string()
    .optional()
    .transform((v) => (v && allowed.has(v) ? v : defaultField));
}

export const sortOrderSchema = z
  .enum(['asc', 'desc', 'ASC', 'DESC'])
  .optional()
  .transform((v) => (String(v || 'desc').toLowerCase() === 'asc' ? 'asc' : 'desc'));

export const idParamSchema = z.object({
  id: positiveIdSchema,
});

export function idListSchema(maxCount = 500, label = 'IDs') {
  return z
    .array(positiveIdSchema, { required_error: `${label} list is required.` })
    .min(1, `Select at least one item.`)
    .max(maxCount, `Cannot process more than ${maxCount} items at once.`);
}

function getJsonDepth(val, depth = 0) {
  if (depth > 20 || val === null || typeof val !== 'object') return depth;
  const entries = Array.isArray(val) ? val : Object.values(val);
  let max = depth + 1;
  for (const item of entries) {
    const d = getJsonDepth(item, depth + 1);
    if (d > max) max = d;
  }
  return max;
}

export function jsonObjectSchema({ maxBytes = 65536, maxDepth = 6, label = 'Data' } = {}) {
  return z
    .record(z.any(), { invalid_type_error: `${label} must be a JSON object.` })
    .refine((obj) => Buffer.byteLength(JSON.stringify(obj), 'utf8') <= maxBytes, `${label} exceeds ${maxBytes} bytes limit.`)
    .refine((obj) => getJsonDepth(obj) <= maxDepth, `${label} nesting depth exceeds ${maxDepth}.`);
}

export const FILE_RULES = {
  excel: {
    maxBytes: 10 * 1024 * 1024,
    maxCount: 1,
    allowedExtensions: ['.xlsx', '.xls', '.csv'],
    maxRows: 50000,
    maxColumns: 100,
  },
  pdf: {
    maxBytes: 25 * 1024 * 1024,
    maxCount: 1,
    allowedExtensions: ['.pdf'],
  },
  image: {
    maxBytes: 5 * 1024 * 1024,
    maxCount: 1,
    allowedExtensions: ['.png', '.jpg', '.jpeg', '.webp'],
  },
  media: {
    maxBytes: 16 * 1024 * 1024,
    maxCount: 1,
    allowedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.pdf', '.mp4'],
  },
  backup: {
    maxBytes: 100 * 1024 * 1024,
    maxCount: 1,
    allowedExtensions: ['.shbak'],
  },
};

// Cross-field helpers
export function allOrNone(data, keys, ctx, message) {
  const present = keys.filter((k) => {
    const v = data?.[k];
    return v !== undefined && v !== null && String(v).trim() !== '';
  });
  if (present.length > 0 && present.length < keys.length) {
    for (const k of keys) {
      if (!present.includes(k)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [k], message });
      }
    }
  }
}

export function requireIfPresent(data, triggerKey, requiredKeys, ctx, message) {
  const tv = data?.[triggerKey];
  if (tv === undefined || tv === null || String(tv).trim() === '') return;
  for (const k of requiredKeys) {
    const v = data?.[k];
    if (v === undefined || v === null || String(v).trim() === '') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [k], message });
    }
  }
}

export function distinct(data, keyA, keyB, ctx, message) {
  const a = data?.[keyA];
  const b = data?.[keyB];
  if (a !== undefined && b !== undefined && String(a).trim().toLowerCase() === String(b).trim().toLowerCase()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [keyB], message });
  }
}

export function dependsOn(data, key, conditionFn, ctx, message) {
  if (conditionFn(data)) {
    const v = data?.[key];
    if (v === undefined || v === null || String(v).trim() === '') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message });
    }
  }
}

export { usernameSchema };
