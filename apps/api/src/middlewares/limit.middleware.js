import { USER_ROLES } from '@social-hub/shared';
import { query } from '../config/db.js';
import { AppError } from '../utils/appError.js';

const LIMIT_QUERIES = {
  users: {
    limitCol: 'max_users',
    countSql: `SELECT COUNT(*)::int AS total FROM client_users WHERE client_id = $1 AND is_active = TRUE AND deleted_at IS NULL`,
    label: 'active users',
  },
  whatsapp_accounts: {
    limitCol: 'max_whatsapp_accounts',
    countSql: `SELECT COUNT(*)::int AS total FROM whatsapp_accounts WHERE client_id = $1 AND is_active = TRUE`,
    label: 'WhatsApp accounts',
  },
  monthly_messages: {
    limitCol: 'max_monthly_messages',
    countSql: `SELECT COUNT(*)::int AS total FROM messages WHERE client_id = $1 AND created_at >= date_trunc('month', NOW())`,
    label: 'monthly messages',
  },
  monthly_pdfs: {
    limitCol: 'max_monthly_pdfs',
    countSql: `SELECT COUNT(*)::int AS total FROM generated_documents WHERE client_id = $1 AND status = 'generated' AND created_at >= date_trunc('month', NOW())`,
    label: 'monthly generated PDFs',
  },
  storage_mb: {
    limitCol: 'max_storage_mb',
    countSql: `SELECT COALESCE(CEIL(SUM(size_bytes) / 1048576.0), 0)::int AS total FROM file_storage WHERE client_id = $1`,
    label: 'storage (MB)',
  },
};

export async function assertClientLimit(req, limitType, increment = 1) {
  if (req.auth?.role === USER_ROLES.SUPER_ADMIN) {
    return;
  }

  const cfg = LIMIT_QUERIES[limitType];
  if (!cfg) {
    throw new Error(`Unknown limit type: ${limitType}`);
  }

  const clientId = req.tenantId || req.auth?.clientId;
  if (!clientId) {
    throw new AppError('Tenant context missing for limit check.', {
      statusCode: 403,
      code: 'TENANT_CONTEXT_MISSING',
    });
  }

  const [limitRes, countRes] = await Promise.all([
    query(`SELECT ${cfg.limitCol} AS max_allowed FROM client_limits WHERE client_id = $1`, [clientId]),
    query(cfg.countSql, [clientId]),
  ]);

  const maxAllowed = limitRes.rows[0]?.max_allowed ?? 0;
  const currentTotal = countRes.rows[0]?.total ?? 0;

  if (currentTotal + increment > maxAllowed) {
    throw new AppError(
      `You have reached your workspace limit for ${cfg.label} (${currentTotal}/${maxAllowed}). Contact your administrator to increase this quota.`,
      {
        statusCode: 403,
        code: 'CLIENT_LIMIT_EXCEEDED',
        details: { limitKey: limitType, limit: maxAllowed, used: currentTotal },
      }
    );
  }
}

/**
 * Enforces Super Admin client limits before resource-consuming operations.
 */
export function checkClientLimit(limitType, increment = 1) {
  return async (req, _res, next) => {
    try {
      await assertClientLimit(req, limitType, increment);
      return next();
    } catch (err) {
      return next(err);
    }
  };
}
