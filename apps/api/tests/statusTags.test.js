import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activeStatusColor,
  campaignStatusColor,
  colorToTone,
  deliveryStatusColor,
  formatStatusLabel,
  getStatusTone,
  STATUS_TONE_PALETTE,
  STATUS_TONES,
} from '../../web/src/lib/statusColors.js';

function relativeLuminance(hex) {
  const [r, g, b] = hex
    .slice(1)
    .match(/../g)
    .map((pair) => {
      const srgb = parseInt(pair, 16) / 255;
      return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
    });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

test('STATUS_TONE_PALETTE passes WCAG AA contrast (>= 4.5:1) for every tone', () => {
  for (const tone of STATUS_TONES) {
    const entry = STATUS_TONE_PALETTE[tone];
    assert.ok(entry, `Missing palette entry for ${tone}`);
    const ratio = contrastRatio(entry.bg, entry.text);
    assert.ok(
      ratio >= 4.5,
      `Tone "${tone}" contrast ratio ${ratio.toFixed(2)} is below 4.5:1 (${entry.text} on ${entry.bg})`
    );
  }
});

test('getStatusTone maps all semantic groups, case/spacing variants, and unknown fallback', () => {
  const successCases = [
    'active',
    'ACTIVE',
    'completed',
    'connected',
    'sent',
    'delivered',
    'read',
    'consented',
    'success',
    'login_success',
    'LOGIN SUCCESS',
    'login-success',
    'online',
    'approved',
    'resolved',
    'verified',
    'on_whatsapp',
  ];
  for (const s of successCases) {
    assert.equal(getStatusTone(s), 'success', `Expected "${s}" -> success`);
  }

  const infoCases = ['processing', 'running', 'scheduled', 'queued', 'qr_ready', 'QR READY', 'sending', 'linking', 'open'];
  for (const s of infoCases) {
    assert.equal(getStatusTone(s), 'info', `Expected "${s}" -> info`);
  }

  const warningCases = ['pending', 'paused', 'draft', 'delayed', 'needs_reconnect', 'qr_expired', 'unknown', 'unchecked', 'acknowledged', 'partial'];
  for (const s of warningCases) {
    assert.equal(getStatusTone(s), 'warning', `Expected "${s}" -> warning`);
  }

  const dangerCases = [
    'failed',
    'error',
    'suspended',
    'rejected',
    'blocked',
    'opted_out',
    'OPTED OUT',
    'login_failed',
    'access_denied',
    'disconnected_with_error',
    'critical',
    'missed',
    'not_on_whatsapp',
    'invalid',
  ];
  for (const s of dangerCases) {
    assert.equal(getStatusTone(s), 'danger', `Expected "${s}" -> danger`);
  }

  const neutralCases = ['cancelled', 'inactive', 'deactivated', 'offline', 'logout', 'LOGOUT', 'archived', 'closed', 'skipped', 'none'];
  for (const s of neutralCases) {
    assert.equal(getStatusTone(s), 'neutral', `Expected "${s}" -> neutral`);
  }

  const accentCases = ['Super Admin', 'client_admin', 'Staff', 'client_staff'];
  for (const s of accentCases) {
    assert.equal(getStatusTone(s), 'accent', `Expected "${s}" -> accent`);
  }

  // Unknown values fall back to neutral
  assert.equal(getStatusTone('some_completely_unknown_status_xyz'), 'neutral');
  assert.equal(getStatusTone(''), 'neutral');
  assert.equal(getStatusTone(null), 'neutral');
});

test('legacy helper functions and colorToTone map consistently', () => {
  assert.equal(deliveryStatusColor('sent'), 'success');
  assert.equal(deliveryStatusColor('scheduled'), 'info');
  assert.equal(deliveryStatusColor('skipped'), 'neutral');
  assert.equal(activeStatusColor('active'), 'success');
  assert.equal(activeStatusColor('inactive'), 'neutral');
  assert.equal(campaignStatusColor('completed'), 'success');
  assert.equal(campaignStatusColor('cancelled'), 'neutral');
  assert.equal(colorToTone('green'), 'success');
  assert.equal(colorToTone('purple'), 'accent');
  assert.equal(colorToTone('volcano'), 'danger');
});

test('formatStatusLabel formats readable Title Case without mutating underlying value', () => {
  const original = 'LOGIN_SUCCESS';
  const formatted = formatStatusLabel(original);
  assert.equal(formatted, 'Login Success');
  assert.equal(original, 'LOGIN_SUCCESS');

  assert.equal(formatStatusLabel('opted_out'), 'Opted Out');
  assert.equal(formatStatusLabel('qr_ready'), 'QR Ready');
  assert.equal(formatStatusLabel('PDF'), 'PDF');
  assert.equal(formatStatusLabel('HTTP 500'), 'HTTP 500');
  assert.equal(formatStatusLabel('v1.2.0'), 'v1.2.0');
  assert.equal(formatStatusLabel('#42'), '#42');
  assert.equal(formatStatusLabel(''), '—');
  assert.equal(formatStatusLabel(null), '—');
});
