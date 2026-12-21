import { AppError } from './appError.js';

/**
 * Enforces opt-in optimistic concurrency when expectedUpdatedAt is supplied.
 * If expectedUpdatedAt is omitted, behaves as a no-op.
 * If provided and the row's updated_at differs, throws 409 STALE_RECORD with no row data.
 */
export function assertExpectedUpdatedAt(rowUpdatedAt, expectedUpdatedAt) {
  if (expectedUpdatedAt === undefined || expectedUpdatedAt === null || expectedUpdatedAt === '') {
    return;
  }
  const actualMs = rowUpdatedAt ? new Date(rowUpdatedAt).getTime() : NaN;
  const expectedMs = new Date(expectedUpdatedAt).getTime();
  if (!Number.isFinite(actualMs) || !Number.isFinite(expectedMs) || actualMs !== expectedMs) {
    throw new AppError('This record was changed by someone else. Reload the latest version and try again.', {
      statusCode: 409,
      code: 'STALE_RECORD',
    });
  }
}
