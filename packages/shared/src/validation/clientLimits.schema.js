import { z } from 'zod';
import { CLIENT_LIMIT_BOUNDS, DEFAULT_CLIENT_LIMITS } from '../constants/clientLimits.js';

function intLimit(key, label) {
  const { min, max } = CLIENT_LIMIT_BOUNDS[key];
  return z
    .number({
      required_error: `${label} is required.`,
      invalid_type_error: `${label} must be a whole number.`,
    })
    .int(`${label} must be a whole number.`)
    .min(min, `${label} must be at least ${min.toLocaleString()}.`)
    .max(max, `${label} must be at most ${max.toLocaleString()}.`);
}

export const clientLimitsSchema = z.object({
  maxUsers: intLimit('maxUsers', 'Max Users'),
  maxDevicesPerUser: intLimit('maxDevicesPerUser', 'Max Devices / User'),
  maxWhatsappAccounts: intLimit('maxWhatsappAccounts', 'Max WhatsApp Accounts'),
  maxMonthlyMessages: intLimit('maxMonthlyMessages', 'Max Monthly Messages'),
  maxMonthlyPdfs: intLimit('maxMonthlyPdfs', 'Max Monthly PDFs'),
  maxStorageMb: intLimit('maxStorageMb', 'Max Storage (MB)'),
});

export const createClientLimitsSchema = z.object({
  maxUsers: intLimit('maxUsers', 'Max Users').default(DEFAULT_CLIENT_LIMITS.maxUsers),
  maxDevicesPerUser: intLimit('maxDevicesPerUser', 'Max Devices / User').default(DEFAULT_CLIENT_LIMITS.maxDevicesPerUser),
  maxWhatsappAccounts: intLimit('maxWhatsappAccounts', 'Max WhatsApp Accounts').default(DEFAULT_CLIENT_LIMITS.maxWhatsappAccounts),
  maxMonthlyMessages: intLimit('maxMonthlyMessages', 'Max Monthly Messages').default(DEFAULT_CLIENT_LIMITS.maxMonthlyMessages),
  maxMonthlyPdfs: intLimit('maxMonthlyPdfs', 'Max Monthly PDFs').default(DEFAULT_CLIENT_LIMITS.maxMonthlyPdfs),
  maxStorageMb: intLimit('maxStorageMb', 'Max Storage (MB)').default(DEFAULT_CLIENT_LIMITS.maxStorageMb),
});
