export class AppError extends Error {
  constructor(message, { statusCode = 400, code = 'BAD_REQUEST', field = null, details = null } = {}) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.field = field;
    this.details = details;
  }
}
