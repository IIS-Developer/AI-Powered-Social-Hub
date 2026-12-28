/**
 * Shared antd Tag color maps for recurring status values.
 * Keep domain-specific one-off colors inline on their pages.
 */

/** WhatsApp message delivery status (sent/delivered/read/failed/pending…). */
export function deliveryStatusColor(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'sent' || s === 'delivered' || s === 'read') return 'green';
  if (s === 'failed') return 'red';
  if (s === 'scheduled') return 'purple';
  if (s === 'processing') return 'blue';
  if (s === 'skipped') return 'gold';
  return 'default';
}

/** Generic active/inactive booleans (accounts, users, templates…). */
export function activeStatusColor(status) {
  return String(status || '').toLowerCase() === 'active' ? 'green' : 'red';
}

/** Campaign lifecycle status. */
export function campaignStatusColor(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'completed') return 'green';
  if (s === 'failed') return 'red';
  if (s === 'paused') return 'orange';
  if (s === 'processing') return 'blue';
  if (s === 'scheduled') return 'purple';
  if (s === 'cancelled') return 'default';
  return 'default';
}
