import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import Redis from 'ioredis';
import { PLATFORM_MODULES, FIELD_TYPES } from '@social-hub/shared';
import { query } from '../../config/db.js';
import { env } from '../../config/env.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { triggerDueScheduledCatchup } from '../../services/scheduledCatchup.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FONT_REPORT_PATH = path.resolve(__dirname, '../../../storage/font-test/font-test-report.json');

const router = Router();

const SCHEMA_AREAS = [
  {
    area: 'Core & Clients',
    tables: ['system_admins', 'clients', 'client_limits', 'subscriptions', 'client_modules', 'system_settings'],
    purpose: 'Multi-tenant organization registry, Super Admin accounts, module toggles, and per-client usage quotas.',
  },
  {
    area: 'Users & Permissions',
    tables: ['client_users', 'roles', 'permissions', 'role_permissions', 'user_roles', 'user_permission_overrides', 'user_devices', 'login_history'],
    purpose: 'RBAC permissions, per-user allow/deny overrides, refresh-token device sessions, and login audit trail.',
  },
  {
    area: 'Dynamic Fields',
    tables: ['custom_fields', 'custom_field_options', 'custom_field_versions', 'client_form_configurations'],
    purpose: 'Per-client dynamic form definitions driving forms, Excel templates, WhatsApp placeholders, and PDF mapping.',
  },
  {
    area: 'Contacts & Excel',
    tables: ['contacts', 'contact_groups', 'contact_group_members', 'import_jobs', 'import_job_errors', 'import_mappings', 'contact_custom_history'],
    purpose: 'Tenant-isolated contacts with JSONB custom_data, consent/opt-out flags, Excel validation jobs, and groups.',
  },
  {
    area: 'WhatsApp',
    tables: ['whatsapp_accounts', 'whatsapp_sessions', 'whatsapp_account_users', 'message_templates', 'campaigns', 'campaign_recipients', 'messages', 'message_status_history', 'whatsapp_webhooks', 'sending_queue', 'opt_out_records'],
    purpose: 'Encrypted Baileys sessions, rate-limited BullMQ queues, message history, webhooks, and DPDP opt-out compliance.',
  },
  {
    area: 'PDF Templates & Delivery',
    tables: ['pdf_templates', 'pdf_template_versions', 'pdf_field_mappings', 'pdf_template_assets', 'pdf_generation_jobs', 'generated_documents', 'document_delivery'],
    purpose: 'Interactive template coordinate ratios (x_ratio/y_ratio), manual & dynamic slot modes, batch generation, and ID-linked delivery.',
  },
  {
    area: 'Common Infrastructure',
    tables: ['file_storage', 'audit_logs', 'notifications', 'background_jobs', 'api_logs'],
    purpose: 'Private file registry, immutable security audit logs, job progress tracking, and API telemetry.',
  },
  {
    area: 'Versions & What\'s New',
    tables: ['app_releases', 'release_targets', 'user_release_views'],
    purpose: 'Semantic release management and targeted once-per-user What\'s New popups.',
  },
];

export async function checkRedisStatus(redisUrl = env.redisUrl) {
  let client = null;
  try {
    // Validate URL before constructing Redis so malformed URLs never throw synchronously
    new URL(String(redisUrl || ''));
    client = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 800,
      retryStrategy: () => null,
    });
    client.on('error', () => {});
    await client.connect();
    const pong = await client.ping();
    await client.quit();
    return { status: pong === 'PONG' ? 'connected' : 'degraded' };
  } catch {
    try {
      client?.disconnect();
    } catch {
      // ignore
    }
    return { status: 'unreachable' };
  }
}

/**
 * @openapi
 * /health:
 *   get:
 *     tags: [Foundation]
 *     summary: Check Express API, PostgreSQL, schema migrations, and Redis connectivity
 *     responses:
 *       200:
 *         description: Health and Phase 1 infrastructure status
 */
const PING_CACHE_TTL_MS = 10_000;
const DETAILS_CACHE_TTL_MS = 5 * 60 * 1000;
let pingCache = { checkedAt: 0, ok: false };
let detailsCache = { checkedAt: 0, tablesCount: 0, migrationsApplied: [], redis: { status: 'unreachable' } };

async function queryWithTimeout(sql, timeoutMs = 2000) {
  let timer;
  try {
    return await Promise.race([
      query(sql),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('DB health ping timed out')), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

router.get('/health', validate({ noInput: true }), async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const now = Date.now();

  let dbOk = pingCache.ok;
  if (now - pingCache.checkedAt >= PING_CACHE_TTL_MS) {
    try {
      await queryWithTimeout('SELECT 1', 2000);
      dbOk = true;
    } catch {
      dbOk = false;
    }
    pingCache = { checkedAt: now, ok: dbOk };
  }

  if (dbOk) {
    triggerDueScheduledCatchup();
  }

  if (now - detailsCache.checkedAt >= DETAILS_CACHE_TTL_MS || (dbOk && detailsCache.tablesCount === 0)) {
    let tablesCount = detailsCache.tablesCount;
    let migrationsApplied = detailsCache.migrationsApplied;
    if (dbOk) {
      try {
        const [tablesRes, migRes] = await Promise.all([
          queryWithTimeout(
            `SELECT COUNT(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public'`,
            2500
          ),
          queryWithTimeout(`SELECT version, applied_at FROM schema_migrations ORDER BY applied_at DESC`, 2500).catch(
            () => ({ rows: [] })
          ),
        ]);
        tablesCount = tablesRes.rows[0]?.count ?? 0;
        migrationsApplied = migRes.rows;
      } catch {
        // retain previous cached details on transient error
      }
    }
    const redis = await checkRedisStatus();
    detailsCache = { checkedAt: now, tablesCount, migrationsApplied, redis };
  }

  const postgres = dbOk
    ? {
        status: 'connected',
        tablesCount: detailsCache.tablesCount,
        migrationsApplied: detailsCache.migrationsApplied,
      }
    : { status: 'unreachable', tablesCount: 0, migrationsApplied: [] };

  return sendSuccess(res, {
    message: 'AI Powered Social Hub API v1 is running.',
    data: {
      service: '@social-hub/api',
      version: '0.1.0',
      phase: 'Phase 1 - Setup, PostgreSQL Design & Auth Foundation',
      postgres,
      redis: detailsCache.redis,
      timestamp: new Date().toISOString(),
    },
  });
});

/**
 * @openapi
 * /foundation/blueprint:
 *   get:
 *     tags: [Foundation]
 *     summary: Get Phase 1 PostgreSQL schema blueprint, module roadmap, and field types
 *     responses:
 *       200:
 *         description: Non-sensitive architectural blueprint metadata
 */
const DATABASE_WORKFLOW_STEPS = [
  {
    step: 1,
    title: 'Core & Tenant Provisioning',
    tables: ['system_admins', 'clients', 'client_limits', 'subscriptions', 'client_modules'],
    summary: 'Super Admin creates each client, sets quotas in client_limits, and enables modules in client_modules.',
  },
  {
    step: 2,
    title: 'RBAC & Refresh Sessions',
    tables: ['client_users', 'roles', 'permissions', 'role_permissions', 'user_devices', 'login_history'],
    summary: 'Users authenticate with bcrypt + JWT; active devices and refresh token hashes are enforced per client limit.',
  },
  {
    step: 3,
    title: 'Dynamic Schema & Contacts JSONB',
    tables: ['custom_fields', 'custom_field_options', 'contacts', 'contact_groups', 'import_jobs'],
    summary: 'Client dynamic fields validate Excel/manual contact entries stored in contacts.custom_data JSONB with unique (client_id, mobile_number).',
  },
  {
    step: 4,
    title: 'WhatsApp Accounts & Bulk Queues',
    tables: ['whatsapp_accounts', 'whatsapp_sessions', 'message_templates', 'campaigns', 'opt_out_records'],
    summary: 'Encrypted Baileys sessions and BullMQ queues send rate-limited messages while skipping opt-out records.',
  },
  {
    step: 5,
    title: 'Interactive Template Placement & PDF Generation',
    tables: ['pdf_templates', 'pdf_template_versions', 'pdf_field_mappings', 'pdf_generation_jobs', 'generated_documents'],
    summary: 'Zoom-safe x_ratio/y_ratio boxes map dynamic fields or manual entry text and output contact_id-linked PDFs.',
  },
  {
    step: 6,
    title: 'ID-Locked Delivery, Audit & Releases',
    tables: ['document_delivery', 'audit_logs', 'app_releases', 'release_targets', 'user_release_views'],
    summary: 'Unique (client_id, generated_document_id, contact_id) blocks duplicate sends while audit_logs and releases track activity.',
  },
];

router.get('/foundation/blueprint', validate({ noInput: true }), async (_req, res) => {
  let fontTestReport = null;
  try {
    const raw = await fs.readFile(FONT_REPORT_PATH, 'utf8');
    fontTestReport = JSON.parse(raw);
  } catch {
    fontTestReport = null;
  }

  return sendSuccess(res, {
    message: 'Phase 1 architectural blueprint.',
    data: {
      schemaAreas: SCHEMA_AREAS,
      workflowSteps: DATABASE_WORKFLOW_STEPS,
      modules: PLATFORM_MODULES,
      fieldTypes: FIELD_TYPES,
      totalTables: SCHEMA_AREAS.reduce((acc, a) => acc + a.tables.length, 0),
      fontTestReport,
    },
  });
});

export default router;
