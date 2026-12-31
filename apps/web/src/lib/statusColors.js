/**
 * Single source of truth for semantic status tones, palette verification,
 * status-to-tone mapping, and human-readable label formatting.
 */

export const STATUS_TONES = Object.freeze([
  'success',
  'info',
  'warning',
  'danger',
  'neutral',
  'accent',
]);

export const STATUS_TONE_PALETTE = Object.freeze({
  success: { bg: '#E3F4E8', border: '#A9DDB7', text: '#14612F' },
  info: { bg: '#E3EFFB', border: '#A7CBEF', text: '#124C85' },
  warning: { bg: '#FFF2DB', border: '#F2CF8B', text: '#7A4A00' },
  danger: { bg: '#FDE7E7', border: '#F3AAAA', text: '#9B1C1C' },
  neutral: { bg: '#ECEDF1', border: '#C9CCD6', text: '#3F4352' },
  accent: { bg: '#EEEAFE', border: '#C5BBF5', text: '#4B34B0' },
});

const STATUS_TO_TONE = new Map([
  // Success
  ['active', 'success'],
  ['completed', 'success'],
  ['connected', 'success'],
  ['sent', 'success'],
  ['delivered', 'success'],
  ['read', 'success'],
  ['consented', 'success'],
  ['success', 'success'],
  ['login success', 'success'],
  ['online', 'success'],
  ['approved', 'success'],
  ['resolved', 'success'],
  ['verified', 'success'],
  ['published', 'success'],
  ['new', 'success'],
  ['my custom', 'success'],
  ['client id indexed', 'success'],
  ['full access', 'success'],
  ['on whatsapp', 'success'],
  ['current', 'success'],
  ['whatsapp', 'success'],
  ['most popular', 'success'],

  // Info
  ['processing', 'info'],
  ['running', 'info'],
  ['scheduled', 'info'],
  ['queued', 'info'],
  ['qr ready', 'info'],
  ['sending', 'info'],
  ['linking', 'info'],
  ['connecting', 'info'],
  ['open', 'info'],
  ['premade', 'info'],
  ['already added', 'info'],
  ['global', 'info'],
  ['message', 'info'],
  ['pdf', 'info'],
  ['backup', 'info'],

  // Warning
  ['pending', 'warning'],
  ['paused', 'warning'],
  ['draft', 'warning'],
  ['delayed', 'warning'],
  ['needs reconnect', 'warning'],
  ['qr expired', 'warning'],
  ['unknown', 'warning'],
  ['unchecked', 'warning'],
  ['acknowledged', 'warning'],
  ['partial', 'warning'],
  ['no consent', 'warning'],
  ['duplicate in file', 'warning'],
  ['unsaved changes', 'warning'],
  ['warning', 'warning'],
  ['worker', 'warning'],
  ['restore', 'warning'],
  ['override', 'warning'],
  ['restricted', 'warning'],

  // Danger
  ['failed', 'danger'],
  ['error', 'danger'],
  ['suspended', 'danger'],
  ['rejected', 'danger'],
  ['blocked', 'danger'],
  ['opted out', 'danger'],
  ['login failed', 'danger'],
  ['access denied', 'danger'],
  ['disconnected with error', 'danger'],
  ['critical', 'danger'],
  ['missed', 'danger'],
  ['not on whatsapp', 'danger'],
  ['invalid', 'danger'],
  ['empty', 'danger'],
  ['backend', 'danger'],
  ['database', 'danger'],

  // Neutral
  ['cancelled', 'neutral'],
  ['canceled', 'neutral'],
  ['inactive', 'neutral'],
  ['deactivated', 'neutral'],
  ['offline', 'neutral'],
  ['logout', 'neutral'],
  ['archived', 'neutral'],
  ['closed', 'neutral'],
  ['skipped', 'neutral'],
  ['none', 'neutral'],
  ['inherited', 'neutral'],
  ['standard workspace', 'neutral'],
  ['disconnected', 'neutral'],

  // Accent (role & category labels only)
  ['super admin', 'accent'],
  ['client admin', 'accent'],
  ['staff', 'accent'],
  ['client staff', 'accent'],
  ['you', 'accent'],
  ['frontend', 'accent'],
  ['platform global', 'accent'],
  ['per recipient', 'accent'],
]);

const LEGACY_COLOR_TO_TONE = Object.freeze({
  success: 'success',
  green: 'success',
  info: 'info',
  blue: 'info',
  processing: 'info',
  geekblue: 'info',
  cyan: 'info',
  warning: 'warning',
  orange: 'warning',
  gold: 'warning',
  danger: 'danger',
  error: 'danger',
  red: 'danger',
  volcano: 'danger',
  magenta: 'danger',
  neutral: 'neutral',
  default: 'neutral',
  grey: 'neutral',
  gray: 'neutral',
  accent: 'accent',
  purple: 'accent',
});

const warnedUnknownValues = new Set();

export function normalizeStatusKey(raw) {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

export function colorToTone(color) {
  if (!color) return null;
  const key = normalizeStatusKey(color);
  return LEGACY_COLOR_TO_TONE[key] || null;
}

export function getStatusTone(raw) {
  const key = normalizeStatusKey(raw);
  if (!key) return 'neutral';
  const mapped = STATUS_TO_TONE.get(key);
  if (mapped) return mapped;

  if (
    typeof process !== 'undefined' &&
    process.env?.NODE_ENV === 'development' &&
    !warnedUnknownValues.has(key)
  ) {
    warnedUnknownValues.add(key);
    console.warn(`[StatusTag] Unknown status value "${raw}", falling back to "neutral".`);
  }
  return 'neutral';
}

const UPPERCASE_TOKENS = new Set(['PDF', 'QR', 'HTTP', 'DB', 'ID', 'API', 'UI', 'URL', 'CSV', 'XLSX', 'SMS']);

export function formatStatusLabel(raw) {
  if (raw === null || raw === undefined || raw === '') return '—';
  const cleaned = String(raw).trim().replace(/_/g, ' ').replace(/\s+/g, ' ');
  if (!cleaned) return '—';

  // Preserve version strings (v1.0.0), IDs (#123), or already-mixed strings with punctuation
  if (/^v\d/i.test(cleaned) || /^#\d/.test(cleaned)) {
    return cleaned;
  }

  return cleaned
    .split(' ')
    .map((word) => {
      const upper = word.toUpperCase();
      if (UPPERCASE_TOKENS.has(upper)) return upper;
      if (/^\d/.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

/** WhatsApp message delivery status (sent/delivered/read/failed/pending…). */
export function deliveryStatusColor(status) {
  return getStatusTone(status || 'pending');
}

/** Generic active/inactive booleans (accounts, users, templates…). */
export function activeStatusColor(status) {
  return getStatusTone(status);
}

/** Campaign lifecycle status. */
export function campaignStatusColor(status) {
  return getStatusTone(status);
}
