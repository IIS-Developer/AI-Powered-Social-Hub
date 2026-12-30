import { AppError } from './appError.js';

/**
 * Parses a route parameter as a strictly positive integer.
 * Throws 400 VALIDATION_ERROR if invalid (e.g. non-numeric, <= 0, or float).
 */
export function parsePositiveIntId(raw, field = 'id') {
  const str = String(raw ?? '').trim();
  if (!/^\d+$/.test(str)) {
    throw new AppError(`Invalid ${field}: must be a positive integer.`, {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      field,
      details: [{ field, path: field, message: `Invalid ${field}: must be a positive integer.` }],
    });
  }
  const num = Number(str);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new AppError(`Invalid ${field}: must be a positive integer.`, {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      field,
      details: [{ field, path: field, message: `Invalid ${field}: must be a positive integer.` }],
    });
  }
  return num;
}

/**
 * Express router.param handler that validates numeric ID parameters before route handlers run.
 */
export function validatePositiveIntParam(field = 'id') {
  return (req, _res, next, value) => {
    try {
      parsePositiveIntId(value, field);
      return next();
    } catch (err) {
      return next(err);
    }
  };
}
