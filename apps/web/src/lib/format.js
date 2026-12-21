/**
 * Shared display/normalization helpers for the web app.
 * Single source of truth — do not re-implement per page.
 */

/** Normalize an arbitrary string to a snake_case field key. */
export function normalizeKey(str) {
  return String(str ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Format a raw phone/mobile for display: "+91 98765 43210" style. */
export function formatDisplayPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  if (digits.length > 10) return `+${digits}`;
  return digits;
}

/** Locale date-time for table cells; em-dash for empty values. */
export function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}
