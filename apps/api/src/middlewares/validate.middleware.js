import path from 'node:path';
import { z } from 'zod';
import {
  FILE_RULES,
  paginationSchema,
  searchQuerySchema,
  sortBySchema,
  sortOrderSchema,
} from '@social-hub/shared';
import { AppError } from '../utils/appError.js';

function formatZodIssues(issues = [], prefix = '') {
  return issues.map((issue) => {
    const joined = (issue.path || []).filter((p) => p !== undefined && p !== null && p !== '').join('.');
    const field = joined || prefix || 'request';
    return {
      field,
      code: issue.code || 'invalid',
      message: issue.message || 'Invalid value.',
    };
  });
}

/**
 * Express middleware that validates params, query, body, and headers with Zod
 * and attaches metadata for automated route coverage verification.
 */
export function validate({
  params = null,
  query = null,
  body = null,
  headers = null,
  noInput = false,
  listConfig = null,
} = {}) {
  const middleware = (req, _res, next) => {
    if (noInput) return next();

    const details = [];

    if (params) {
      const r = params.safeParse(req.params || {});
      if (!r.success) details.push(...formatZodIssues(r.error.issues, 'params'));
      else req.params = r.data;
    }
    if (query) {
      const r = query.safeParse(req.query || {});
      if (!r.success) details.push(...formatZodIssues(r.error.issues, 'query'));
      else req.query = r.data;
    }
    if (body) {
      const r = body.safeParse(req.body ?? {});
      if (!r.success) details.push(...formatZodIssues(r.error.issues, 'body'));
      else req.body = r.data;
    }
    if (headers) {
      const r = headers.safeParse(req.headers || {});
      if (!r.success) details.push(...formatZodIssues(r.error.issues, 'headers'));
    }

    if (details.length > 0) {
      return next(
        new AppError(details[0].message || 'Validation failed.', {
          statusCode: 400,
          code: 'VALIDATION_ERROR',
          details,
        })
      );
    }
    return next();
  };

  middleware.__validationMeta = {
    params: Boolean(params),
    query: Boolean(query),
    body: Boolean(body),
    headers: Boolean(headers),
    noInput: Boolean(noInput),
    listConfig: listConfig || null,
  };

  return middleware;
}

export function listQuerySchema(sortFields, defaultSort, extraShape = {}) {
  return z
    .object({
      page: z.coerce.number().int().min(1, 'Page must be at least 1.').optional(),
      pageSize: z.coerce.number().int().min(1, 'Page size must be at least 1.').max(100, 'Page size cannot exceed 100.').optional(),
      limit: z.coerce.number().int().min(1, 'Limit must be at least 1.').max(500, 'Limit cannot exceed 500.').optional(),
      search: searchQuerySchema.optional(),
      q: searchQuerySchema.optional(),
      sortBy: sortBySchema(sortFields, defaultSort).optional(),
      sortOrder: sortOrderSchema.optional(),
      ...extraShape,
    })
    .passthrough();
}

function detectMagicType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return 'unknown';
  if (buf.subarray(0, 4).toString('ascii') === '%PDF') return 'pdf';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return 'zip';
  if (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) return 'ole';
  if (buf.subarray(0, 8).toString('ascii') === 'SHBKUP01') return 'shbak';
  return 'text_or_other';
}

/**
 * Shared file upload validation middleware (extension, size, count, magic bytes).
 */
export function validateUpload({ kind = 'excel', required = true, field = 'file' } = {}) {
  const rule = FILE_RULES[kind] || FILE_RULES.excel;
  const middleware = (req, _res, next) => {
    const files = Array.isArray(req.files)
      ? req.files
      : req.file
        ? [req.file]
        : [];

    if (files.length === 0) {
      if (!required) return next();
      return next(
        new AppError('Please upload a file.', {
          statusCode: 400,
          code: 'VALIDATION_ERROR',
          details: [{ field, code: 'required', message: 'File is required.' }],
        })
      );
    }

    if (files.length > rule.maxCount) {
      return next(
        new AppError(`Too many files uploaded (max ${rule.maxCount}).`, {
          statusCode: 400,
          code: 'VALIDATION_ERROR',
          details: [{ field, code: 'too_big', message: `Maximum ${rule.maxCount} file(s) allowed.` }],
        })
      );
    }

    for (const f of files) {
      const ext = path.extname(String(f.originalname || '')).toLowerCase();
      if (!rule.allowedExtensions.includes(ext)) {
        return next(
          new AppError(`Unsupported file type "${ext || 'unknown'}".`, {
            statusCode: 400,
            code: 'VALIDATION_ERROR',
            details: [{ field, code: 'invalid_file_type', message: `Allowed extensions: ${rule.allowedExtensions.join(', ')}` }],
          })
        );
      }
      if (Number(f.size || f.buffer?.length || 0) > rule.maxBytes) {
        return next(
          new AppError('Uploaded file exceeds maximum allowed size.', {
            statusCode: 400,
            code: 'VALIDATION_ERROR',
            details: [{ field, code: 'file_too_large', message: `File must be ${Math.round(rule.maxBytes / 1048576)} MB or smaller.` }],
          })
        );
      }
      if (Buffer.isBuffer(f.buffer) && f.buffer.length >= 4) {
        const magic = detectMagicType(f.buffer);
        if (kind === 'pdf' && magic !== 'pdf') {
          return next(
            new AppError('Uploaded file is not a valid PDF document.', {
              statusCode: 400,
              code: 'INVALID_PDF_FILE',
              details: [{ field, code: 'invalid_magic', message: 'Invalid PDF header.' }],
            })
          );
        }
        if (kind === 'image' && !['png', 'jpeg', 'webp'].includes(magic)) {
          return next(
            new AppError('Uploaded file is not a valid image.', {
              statusCode: 400,
              code: 'VALIDATION_ERROR',
              details: [{ field, code: 'invalid_magic', message: 'Invalid image file signature.' }],
            })
          );
        }
        if (kind === 'excel' && ext === '.xlsx' && magic !== 'zip') {
          return next(
            new AppError('Uploaded file is not a valid .xlsx spreadsheet.', {
              statusCode: 400,
              code: 'INVALID_FILE_FORMAT',
              details: [{ field, code: 'invalid_magic', message: 'Invalid XLSX file signature.' }],
            })
          );
        }
        if (kind === 'backup' && magic !== 'shbak') {
          return next(
            new AppError('Unsupported backup file format.', {
              statusCode: 400,
              code: 'BACKUP_INVALID_FILE',
              details: [{ field, code: 'invalid_magic', message: 'Invalid backup header.' }],
            })
          );
        }
      }
    }
    return next();
  };

  middleware.__fileValidationMeta = { kind, required };
  return middleware;
}

export function validateSocketPayload(schema, payload) {
  const res = schema.safeParse(payload ?? {});
  return res.success ? { ok: true, data: res.data } : { ok: false, issues: res.error.issues };
}

export function validateJobPayload(schema, data, jobName = 'job') {
  const res = schema.safeParse(data ?? {});
  if (!res.success) {
    const msg = res.error.issues.map((i) => `${i.path.join('.') || 'data'}: ${i.message}`).join('; ');
    throw new Error(`[${jobName}] Invalid job payload: ${msg}`);
  }
  return res.data;
}

export const emptyBodySchema = z.object({}).passthrough();
