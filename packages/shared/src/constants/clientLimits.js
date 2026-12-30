/**
 * Shared client quota defaults, bounds, and field metadata.
 * Single source of truth for Create Client, Edit Quotas, and API validation.
 */

export const DEFAULT_CLIENT_LIMITS = Object.freeze({
  maxUsers: 15,
  maxDevicesPerUser: 3,
  maxWhatsappAccounts: 2,
  maxMonthlyMessages: 10000,
  maxMonthlyPdfs: 5000,
  maxStorageMb: 2048,
});

export const CLIENT_LIMIT_BOUNDS = Object.freeze({
  maxUsers: { min: 1, max: 100_000 },
  maxDevicesPerUser: { min: 1, max: 100 },
  maxWhatsappAccounts: { min: 0, max: 1_000 },
  maxMonthlyMessages: { min: 0, max: 100_000_000 },
  maxMonthlyPdfs: { min: 0, max: 10_000_000 },
  maxStorageMb: { min: 10, max: 10_000_000 },
});

export const CLIENT_LIMIT_FIELDS = Object.freeze([
  {
    name: 'maxUsers',
    dbColumn: 'max_users',
    label: 'Max Users',
    min: CLIENT_LIMIT_BOUNDS.maxUsers.min,
    max: CLIENT_LIMIT_BOUNDS.maxUsers.max,
    defaultValue: DEFAULT_CLIENT_LIMITS.maxUsers,
  },
  {
    name: 'maxDevicesPerUser',
    dbColumn: 'max_devices_per_user',
    label: 'Max Devices / User',
    min: CLIENT_LIMIT_BOUNDS.maxDevicesPerUser.min,
    max: CLIENT_LIMIT_BOUNDS.maxDevicesPerUser.max,
    defaultValue: DEFAULT_CLIENT_LIMITS.maxDevicesPerUser,
  },
  {
    name: 'maxWhatsappAccounts',
    dbColumn: 'max_whatsapp_accounts',
    label: 'Max WhatsApp Accounts',
    min: CLIENT_LIMIT_BOUNDS.maxWhatsappAccounts.min,
    max: CLIENT_LIMIT_BOUNDS.maxWhatsappAccounts.max,
    defaultValue: DEFAULT_CLIENT_LIMITS.maxWhatsappAccounts,
  },
  {
    name: 'maxMonthlyMessages',
    dbColumn: 'max_monthly_messages',
    label: 'Max Monthly Messages',
    min: CLIENT_LIMIT_BOUNDS.maxMonthlyMessages.min,
    max: CLIENT_LIMIT_BOUNDS.maxMonthlyMessages.max,
    defaultValue: DEFAULT_CLIENT_LIMITS.maxMonthlyMessages,
  },
  {
    name: 'maxMonthlyPdfs',
    dbColumn: 'max_monthly_pdfs',
    label: 'Max Monthly PDFs',
    min: CLIENT_LIMIT_BOUNDS.maxMonthlyPdfs.min,
    max: CLIENT_LIMIT_BOUNDS.maxMonthlyPdfs.max,
    defaultValue: DEFAULT_CLIENT_LIMITS.maxMonthlyPdfs,
  },
  {
    name: 'maxStorageMb',
    dbColumn: 'max_storage_mb',
    label: 'Max Storage (MB)',
    min: CLIENT_LIMIT_BOUNDS.maxStorageMb.min,
    max: CLIENT_LIMIT_BOUNDS.maxStorageMb.max,
    defaultValue: DEFAULT_CLIENT_LIMITS.maxStorageMb,
  },
]);
