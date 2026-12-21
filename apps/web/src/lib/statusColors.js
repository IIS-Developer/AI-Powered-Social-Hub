/**
 * Shared antd Tag color maps for recurring status values.
 * Keep domain-specific one-off colors inline on their pages.
 */

/** WhatsApp message delivery status (sent/delivered/read/failed/pending…). */
export function deliveryStatusColor(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'sent' || s === 'delivered' || s === 'read') return 'green';
  if (s === 'failed') return 'red';
  return 'default';
}

/** Generic active/inactive booleans (accounts, users, templates…). */
export function activeStatusColor(status) {
  return String(status || '').toLowerCase() === 'active' ? 'green' : 'red';
}

/** Campaign lifecycle status. */
export function campaignStatusColor(status) {
  return String(status || '').toLowerCase() === 'completed' ? 'green' : 'purple';
}
