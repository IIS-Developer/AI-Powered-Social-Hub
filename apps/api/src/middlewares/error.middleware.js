import { ZodError } from 'zod';
import { sendError } from '../utils/apiResponse.js';
import { AppError } from '../utils/appError.js';
import { recordErrorLog } from '../services/errorLog.service.js';

function setRetryAfterHeader(res, seconds = 5) {
  if (typeof res?.setHeader !== 'function') return;
  const existing = typeof res.getHeader === 'function' ? res.getHeader('Retry-After') : null;
  if (!existing) {
    const val = Math.max(1, Math.ceil(Number(seconds) || 5));
    res.setHeader('Retry-After', String(val));
  }
}

function logServerError(err, req, statusCode) {
  console.error(
    JSON.stringify({
      level: 'error',
      scope: 'api_error',
      requestId: req?.requestId || null,
      method: req?.method || null,
      path: req?.originalUrl || req?.url || null,
      statusCode,
      errorName: err?.name || 'Error',
      errorCode: err?.code || null,
      message: err?.message || 'Unexpected error',
      stack: err?.stack || null,
    })
  );
  recordErrorLog({
    errorId: req?.requestId || null,
    errorName: err?.name || 'Error',
    errorType: err?.code && /^[0-9A-Z]{5}$/.test(String(err.code)) ? 'database' : 'backend',
    severity: statusCode >= 500 ? 'error' : 'warning',
    message: err?.message || 'Unexpected server error',
    stackTrace: err?.stack || null,
    sourcePath: req?.originalUrl || req?.url || null,
    httpStatus: statusCode,
    actorRole: req?.auth?.role || req?.auth?.actorType || null,
    actorId: req?.auth?.userId || null,
    clientId: req?.tenantId || req?.auth?.clientId || null,
    metadata: { method: req?.method || null, code: err?.code || null },
  }).catch(() => {});
}

export function notFoundHandler(req, res) {
  return sendError(res, {
    statusCode: 404,
    code: 'NOT_FOUND',
    message: `Endpoint not found: ${req.method} ${req.originalUrl}`,
  });
}

/**
 * Global Express error handler.
 * Maps Zod, body-parser, Multer, PostgreSQL, file parser, and AppError
 * into one consistent JSON envelope with requestId.
 * Never returns raw database errors or stack traces to clients.
 */
export function errorHandler(err, req, res, _next) {
  if (err instanceof AppError) {
    if (err.statusCode === 429 || err.statusCode === 503) {
      setRetryAfterHeader(res, err.details?.retryAfterSeconds || 5);
    }
    if (err.statusCode >= 500) {
      logServerError(err, req, err.statusCode);
    }
    return sendError(res, {
      statusCode: err.statusCode,
      code: err.code,
      message: err.message,
      field: err.field || err.details?.field || null,
      details: err.details,
    });
  }

  if (err instanceof ZodError) {
    return sendError(res, {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed.',
      details: err.errors.map((issue) => ({
        field: issue.path.join('.'),
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }

  // Body parser JSON syntax & payload size errors
  if (err?.type === 'entity.parse.failed') {
    return sendError(res, {
      statusCode: 400,
      code: 'INVALID_JSON',
      message: 'Invalid JSON in request body.',
    });
  }

  if (err?.type === 'entity.too.large' || err?.status === 413 || err?.statusCode === 413) {
    return sendError(res, {
      statusCode: 413,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Request payload exceeds the allowed size limit.',
    });
  }

  // Multer upload errors
  if (err?.name === 'MulterError') {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return sendError(res, {
        statusCode: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Uploaded file exceeds the maximum allowed size (25 MB).',
      });
    }
    return sendError(res, {
      statusCode: 400,
      code: 'INVALID_UPLOAD',
      message: 'File upload failed. Please check the file and try again.',
    });
  }

  // PostgreSQL error codes (never leak SQL, table, column, or constraint names)
  if (err && typeof err.code === 'string') {
    if (err.code === '23505') {
      if (err.constraint === 'idx_client_users_username_unique') {
        return sendError(res, {
          statusCode: 409,
          code: 'USERNAME_TAKEN',
          field: 'username',
          message: 'Username is already taken. Please choose a different username.',
        });
      }
      const constraintMap = {
        clients_client_code_key: { field: 'slug', message: 'A shop with this URL slug is already registered.' },
        client_users_client_id_email_key: { field: 'email', message: 'A team member with this email is already registered.' },
        system_admins_email_key: { field: 'email', message: 'An admin with this email is already registered.' },
        contacts_client_id_mobile_number_key: { field: 'mobileNumber', message: 'This mobile number is already registered in contacts.' },
        contact_groups_client_id_name_key: { field: 'name', message: 'A contact group with this name already exists.' },
        custom_fields_client_id_field_key_key: { field: 'fieldKey', message: 'A custom field with this key already exists.' },
        app_releases_version_key: { field: 'version', message: 'A release with this version already exists.' },
      };
      const mapped = err.constraint ? constraintMap[err.constraint] : null;
      if (mapped) {
        return sendError(res, {
          statusCode: 409,
          code: 'ALREADY_REGISTERED',
          field: mapped.field,
          message: mapped.message,
        });
      }
      return sendError(res, {
        statusCode: 409,
        code: 'DUPLICATE_RECORD',
        message: 'A record with the same unique identifier already exists.',
      });
    }
    if (err.code === '23503') {
      return sendError(res, {
        statusCode: 409,
        code: 'RECORD_IN_USE',
        message: 'This record is referenced by other data and cannot be modified or removed.',
      });
    }
    if (err.code === '23502') {
      return sendError(res, {
        statusCode: 422,
        code: 'MISSING_REQUIRED_FIELD',
        message: 'A required field is missing.',
      });
    }
    if (['22P02', '22001', '22003', '22007', '22008'].includes(err.code)) {
      return sendError(res, {
        statusCode: 400,
        code: 'INVALID_INPUT',
        message: 'One or more input values have an invalid format or range.',
      });
    }
    if (err.code === '23514') {
      if (err.constraint === 'chk_client_users_username_format') {
        return sendError(res, {
          statusCode: 400,
          code: 'INVALID_USERNAME',
          field: 'username',
          message: 'Username format is invalid.',
        });
      }
      return sendError(res, {
        statusCode: 400,
        code: 'DATA_CONSTRAINT_ERROR',
        message: 'Input violates database field constraints.',
      });
    }
    if (err.code === '40P01' || err.code === '40001') {
      setRetryAfterHeader(res, 2);
      return sendError(res, {
        statusCode: 503,
        code: 'TRANSACTION_CONFLICT',
        message: 'A temporary data conflict occurred. Please retry.',
      });
    }
    if (err.code === '57014') {
      return sendError(res, {
        statusCode: 504,
        code: 'QUERY_TIMEOUT',
        message: 'The request took too long to process. Please try again.',
      });
    }
    if (err.code === 'ECONNREFUSED' || err.code === '57P01' || err.code === '57P03') {
      setRetryAfterHeader(res, 5);
      return sendError(res, {
        statusCode: 503,
        code: 'DATABASE_UNAVAILABLE',
        message: 'Database service is currently unavailable.',
      });
    }
  }

  // PostgreSQL pool connection timeout / unexpected disconnect
  const rawMsg = String(err?.message || '');
  if (/timeout exceeded when trying to connect|Connection terminated unexpectedly/i.test(rawMsg)) {
    setRetryAfterHeader(res, 5);
    return sendError(res, {
      statusCode: 503,
      code: 'DATABASE_UNAVAILABLE',
      message: 'Database service is currently unavailable.',
    });
  }

  // Corrupt ExcelJS / CSV or PDF parse / encrypted PDF errors
  if (/end of central directory|invalid signature|corrupt zip|cfb|can't find end of central|unsupported file|failed to parse.*xlsx/i.test(rawMsg)) {
    return sendError(res, {
      statusCode: 400,
      code: 'INVALID_FILE_FORMAT',
      message: "We couldn't read this file. Make sure it's a valid .xlsx or .csv.",
    });
  }
  if (/encrypted|password|No PDF header found|Failed to parse PDF|Invalid PDF/i.test(rawMsg)) {
    return sendError(res, {
      statusCode: 400,
      code: 'INVALID_FILE_FORMAT',
      message: 'This PDF is damaged or password-protected.',
    });
  }

  logServerError(err, req, 500);
  return sendError(res, {
    statusCode: 500,
    code: 'INTERNAL_ERROR',
    message: 'Something went wrong on our side.',
  });
}
