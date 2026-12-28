import { AppError } from './appError.js';

/**
 * Parses an optional ISO schedule timestamp and ensures it is in the future.
 */
export function parseFutureScheduledAt(raw, minAheadMs = 5_000) {
  if (raw === undefined || raw === null || raw === '') return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime()) || d.getTime() < Date.now() + minAheadMs) {
    throw new AppError('Scheduled time must be in the future.', {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      field: 'scheduledAt',
    });
  }
  return d;
}
