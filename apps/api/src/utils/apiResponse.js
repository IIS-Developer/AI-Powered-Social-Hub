export function sendSuccess(res, { statusCode = 200, message = 'OK', data = null, meta = null } = {}) {
  const payload = {
    success: true,
    message,
    data,
    timestamp: new Date().toISOString(),
  };

  if (meta !== null) {
    payload.meta = meta;
  }

  return res.status(statusCode).json(payload);
}

export function sendError(
  res,
  { statusCode = 500, code = 'INTERNAL_ERROR', message = 'Something went wrong', field = null, details = null, requestId = null } = {}
) {
  const errorBody = {
    code,
    message,
  };

  if (field) {
    errorBody.field = field;
  }

  if (details !== null) {
    errorBody.details = details;
  }

  const resolvedRequestId = requestId ?? res.locals?.requestId ?? res.req?.requestId ?? null;

  return res.status(statusCode).json({
    success: false,
    error: errorBody,
    requestId: resolvedRequestId,
    timestamp: new Date().toISOString(),
  });
}
