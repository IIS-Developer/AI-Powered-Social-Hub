/**
 * Shared phone-number helpers for backend modules.
 * Single source of truth for digit extraction, lookup keys, and matching.
 */

/** Strip everything except digits. */
export function digitsOnly(value) {
  return String(value || '').replace(/\D/g, '');
}

/**
 * Normalizes a 10-digit Indian mobile number (with optional +91 / 0091 / 0 prefix)
 * into canonical `91XXXXXXXXXX` format, or returns null if invalid.
 */
export function normalizeIndianMobile(raw) {
  let digits = digitsOnly(raw);
  if (!digits) return null;
  if (digits.startsWith('0091') && digits.length > 10) {
    digits = digits.slice(4);
  } else if (digits.startsWith('91') && digits.length > 10) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0') && digits.length === 11) {
    digits = digits.slice(1);
  }
  if (!/^\d{10}$/.test(digits)) return null;
  return `91${digits}`;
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

/**
 * Extracts real phone digits from a Baileys JID (e.g. "919876543210:12@s.whatsapp.net" -> "919876543210").
 * Ignores opaque "@lid" identifiers so they are never treated as phone numbers.
 */
export function extractPhoneFromWaJid(rawJid) {
  const str = String(rawJid || '').trim();
  if (!str || str.includes('@lid')) return '';
  const userPart = str.split('@')[0].split(':')[0];
  const digits = digitsOnly(userPart);
  return digits.length >= 7 ? digits : '';
}

/** Masks a phone number for safe UI/audit display without leaking full digits. */
export function maskPhoneForDisplay(phone) {
  const d = digitsOnly(phone);
  if (d.length <= 4) return 'unknown';
  return `+${d.slice(0, 3)} XXXXX-${d.slice(-4)}`;
}
