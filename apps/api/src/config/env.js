import dotenv from 'dotenv';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const isProd = process.env.NODE_ENV === 'production';

function requireSecret(name, fallbackDevValue) {
  const val = process.env[name];
  if (val && val.trim().length > 0) return val.trim();
  if (isProd) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return fallbackDevValue;
}

function normalizeRedisUrl(raw) {
  const cleaned = String(raw || 'redis://localhost:6379').trim().replace(/^['"]|['"]$/g, '');
  if (cleaned.includes('.upstash.io') && cleaned.startsWith('redis://')) {
    return `rediss://${cleaned.slice('redis://'.length)}`;
  }
  return cleaned;
}

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 4000),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:3000',
  databaseUrl:
    process.env.DATABASE_URL ||
    `postgresql://${process.env.POSTGRES_USER || 'postgres'}:${process.env.POSTGRES_PASSWORD || 'postgres'}@${process.env.POSTGRES_HOST || 'localhost'}:${process.env.POSTGRES_PORT || '5432'}/${process.env.POSTGRES_DB || 'ai_social_hub'}`,
  redisUrl: normalizeRedisUrl(process.env.REDIS_URL),
  jwtAccessSecret: requireSecret('JWT_ACCESS_SECRET', 'dev-only-access-secret-change-in-env'),
  jwtRefreshSecret: requireSecret('JWT_REFRESH_SECRET', 'dev-only-refresh-secret-change-in-env'),
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  requireSendVerification: String(process.env.REQUIRE_SEND_VERIFICATION || 'false').trim().toLowerCase() === 'true',
  sendVerifySecret: process.env.SEND_VERIFY_SECRET ? String(process.env.SEND_VERIFY_SECRET).trim() : '',
  imageWebpEnabled: String(process.env.IMAGE_WEBP_ENABLED ?? 'true').trim().toLowerCase() !== 'false',
  imageWebpQuality: String(process.env.IMAGE_WEBP_QUALITY || 'auto:good').trim() || 'auto:good',
  imageMaxDimension: Math.max(200, Math.min(4096, Number(process.env.IMAGE_MAX_DIMENSION || 2000) || 2000)),
  backupEnabled: String(process.env.BACKUP_ENABLED ?? 'true').trim().toLowerCase() !== 'false',
  backupRestoreEnabled: String(process.env.BACKUP_RESTORE_ENABLED || 'false').trim().toLowerCase() === 'true',
  backupEncryptionKey: process.env.BACKUP_ENCRYPTION_KEY ? String(process.env.BACKUP_ENCRYPTION_KEY).trim() : '',
  backupMaxMb: Math.max(5, Math.min(500, Number(process.env.BACKUP_MAX_MB || 100) || 100)),
  storageRoot:
    process.env.STORAGE_ROOT ||
    (process.env.VERCEL ? path.join(os.tmpdir(), 'socialhub-storage') : path.resolve(__dirname, '../../storage')),
  resetLinkMaxAgeDays: Math.max(0, Number(process.env.RESET_LINK_MAX_AGE_DAYS || 0) || 0),
  resetOtpRequired: String(process.env.RESET_OTP_REQUIRED ?? 'true').trim().toLowerCase() !== 'false',
  otpTtlSeconds: Math.max(60, Math.min(1800, Number(process.env.OTP_TTL_SECONDS || 300) || 300)),
  otpMaxAttempts: Math.max(1, Math.min(10, Number(process.env.OTP_MAX_ATTEMPTS || 5) || 5)),
  otpResendCooldownSeconds: Math.max(15, Math.min(600, Number(process.env.OTP_RESEND_COOLDOWN_SECONDS || 60) || 60)),
  linkMaxFailedOtpAttempts: Math.max(5, Math.min(25, Number(process.env.LINK_MAX_FAILED_OTP_ATTEMPTS || 10) || 10)),
  otpHourlyLimitPerLink: Math.max(1, Math.min(20, Number(process.env.OTP_HOURLY_LIMIT_PER_LINK || 5) || 5)),
  emailDriver: String(process.env.EMAIL_DRIVER || 'none').trim().toLowerCase(),
  gmailClientId: String(process.env.GMAIL_CLIENT_ID || '').trim(),
  gmailClientSecret: String(process.env.GMAIL_CLIENT_SECRET || '').trim(),
  gmailRefreshToken: String(process.env.GMAIL_REFRESH_TOKEN || '').trim(),
  gmailSender: String(process.env.GMAIL_SENDER || '').trim(),
  swaggerAccess: String(
    process.env.SWAGGER_ACCESS || (isProd ? 'protected' : 'public')
  ).trim().toLowerCase(),
};

const envSchema = z.object({
  nodeEnv: z.enum(['development', 'test', 'production', 'staging']).default('development'),
  port: z.number().int().min(1).max(65535),
  databaseUrl: z.string().min(1, 'DATABASE_URL is required'),
  redisUrl: z.string().min(1, 'REDIS_URL is required'),
  jwtAccessSecret: z.string().min(8, 'JWT_ACCESS_SECRET must be at least 8 characters'),
  jwtRefreshSecret: z.string().min(8, 'JWT_REFRESH_SECRET must be at least 8 characters'),
  imageMaxDimension: z.number().int().min(200).max(4096),
  backupMaxMb: z.number().int().min(5).max(500),
  emailDriver: z.enum(['gmail_api', 'smtp', 'none']).default('none'),
});

export function validateEnv(targetEnv = env) {
  const res = envSchema.safeParse(targetEnv);
  if (!res.success) {
    const details = res.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`[Env] Invalid environment configuration: ${details}`);
  }
  return res.data;
}

validateEnv();

const allowedOrigins = new Set(
  env.corsOrigin
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
);
allowedOrigins.add('http://localhost:3000');
allowedOrigins.add('http://127.0.0.1:3000');
for (const vercelHost of [
  process.env.VERCEL_URL,
  process.env.VERCEL_BRANCH_URL,
  process.env.VERCEL_PROJECT_PRODUCTION_URL,
]) {
  if (vercelHost) {
    allowedOrigins.add(`https://${String(vercelHost).trim()}`);
  }
}

const baseDomain = String(process.env.APP_BASE_DOMAIN || '').trim().toLowerCase();
const escapedBase = baseDomain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const prodBaseRegex = baseDomain ? new RegExp(`^https:\\/\\/([a-z0-9-]+\\.)?${escapedBase}$`, 'i') : null;

export function isAllowedCorsOrigin(origin) {
  if (!origin) return true;
  if (allowedOrigins.has(origin)) return true;
  if (/^http:\/\/[a-z0-9-]+\.localhost:3000$/i.test(origin)) return true;
  if (env.nodeEnv !== 'production' && /^https?:\/\/([a-z0-9-]+\.)?(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return true;
  }
  if (prodBaseRegex && prodBaseRegex.test(origin)) return true;
  return false;
}
