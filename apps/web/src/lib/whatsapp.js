/**
 * Shared WhatsApp sender helpers — account online check and Select options.
 */

/** True when the account's live or stored status means it can send. */
export function isWhatsappAccountOnline(acc) {
  if (!acc) return false;
  return (
    acc.live_status === 'active' ||
    String(acc.status || '').toLowerCase() === 'connected'
  );
}

/** antd Select options for "Send From" pickers across pages. */
export function whatsappSenderOptions(accounts = []) {
  return (accounts || []).map((acc) => ({
    value: Number(acc.id),
    label: `${acc.label} — ${isWhatsappAccountOnline(acc) ? 'ACTIVE' : 'OFFLINE'}`,
  }));
}
