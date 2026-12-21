/**
 * Shared phone-number helpers for backend modules.
 * Single source of truth for digit extraction, lookup keys, and matching.
 */

/** Strip everything except digits. */
export function digitsOnly(value) {
  return String(value || '').replace(/\D/g, '');
}

/**
 * Lookup keys for a digit string: the full number plus its last 10 digits
 * (covers +91/0-prefixed variants of the same subscriber).
 */
export function phoneLookupKeys(digits) {
  const d = String(digits || '');
  if (!d) return [];
  const keys = [d];
  if (d.length > 10) keys.push(d.slice(-10));
  return keys;
}

/**
 * Lenient phone equality used for WhatsApp account matching:
 * strips non-digits and leading zeros, compares full or last-10 digits.
 * Empty inputs count as a match (nothing to compare).
 */
export function phonesMatch(a, b) {
  const da = digitsOnly(a).replace(/^0+/, '');
  const db = digitsOnly(b).replace(/^0+/, '');
  if (!da || !db) return true;
  if (da === db) return true;
  if (da.length >= 10 && db.length >= 10) {
    return da.slice(-10) === db.slice(-10);
  }
  return false;
}
