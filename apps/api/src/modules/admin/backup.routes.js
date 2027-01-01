import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { positiveIdSchema, USER_ROLES } from '@social-hub/shared';
import { pool, query } from '../../config/db.js';
import { env } from '../../config/env.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { setMaintenanceMode } from '../../middlewares/maintenance.middleware.js';
import { requireRole } from '../../middlewares/permission.middleware.js';
import { validate, validateUpload } from '../../middlewares/validate.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { invalidateAuthContext } from '../../services/permissions.service.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { AppError } from '../../utils/appError.js';
import { verifyPassword } from '../../utils/password.js';
import {
  cleanupTempFile,
  createLogicalBackupBuffer,
  executeLogicalRestore,
  getBackupTempPath,
  validateBackupArchive,
} from './backup.service.js';

const router = Router();
router.use(authenticate, requireRole(USER_ROLES.SUPER_ADMIN));

const restoreSessions = new Map();

const uploadBackup = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, _file, cb) => cb(null, `sh-restore-upload-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.shbak`),
  }),
  limits: { fileSize: Number(env.backupMaxMb || 100) * 1024 * 1024 },
});

async function verifySuperAdminPassword(userId, password) {
  const res = await query(
    `SELECT id, password_hash FROM system_admins WHERE id = $1 AND is_active = TRUE LIMIT 1`,
    [userId]
  );
  if (res.rowCount === 0) {
    throw new AppError('Invalid password.', { statusCode: 403, code: 'INVALID_CREDENTIALS' });
  }
  const ok = await verifyPassword(String(password || ''), res.rows[0].password_hash);
  if (!ok) {
    throw new AppError('Invalid password.', { statusCode: 403, code: 'INVALID_CREDENTIALS' });
  }
}

const jobIdParamsSchema = z.object({ jobId: positiveIdSchema });
const restoreValidateBodySchema = z.object({ passphrase: z.string().max(128).optional().default('') }).passthrough();

router.get('/config', validate({ noInput: true }), (_req, res) => {
  return sendSuccess(res, {
    message: 'Backup configuration retrieved.',
    data: {
      backupEnabled: env.backupEnabled,
      restoreEnabled: env.backupRestoreEnabled,
      hasServerKey: Boolean(env.backupEncryptionKey),
      maxMb: env.backupMaxMb,
    },
  });
});

router.get('/jobs', validate({ noInput: true }), async (_req, res, next) => {
  try {
    const r = await query(
      `SELECT id, job_type, status, progress, stage, size_bytes, checksum_sha256,
              latest_migration, row_counts, error_message, started_at, finished_at, created_at
       FROM db_backup_jobs
       ORDER BY id DESC
       LIMIT 20`
    );
    return sendSuccess(res, { message: 'Backup jobs retrieved.', data: r.rows });
  } catch (err) {
    if (err?.code === '42P01') {
      return sendSuccess(res, {
        message: 'Backup jobs table not initialized yet (run migration 009_db_backup_jobs.sql).',
        data: [],
      });
    }
    return next(err);
  }
});

router.get('/jobs/:jobId', validate({ params: jobIdParamsSchema }), async (req, res, next) => {
  try {
    const jobId = Number(req.params.jobId);
    if (!Number.isInteger(jobId) || jobId <= 0) {
      throw new AppError('Invalid job ID.', { statusCode: 400, code: 'VALIDATION_ERROR' });
    }
    const r = await query(
      `SELECT id, job_type, status, progress, stage, size_bytes, checksum_sha256,
              latest_migration, row_counts, error_message, started_at, finished_at, created_at
       FROM db_backup_jobs
       WHERE id = $1
       LIMIT 1`,
      [jobId]
    );
    if (r.rowCount === 0) {
      throw new AppError('Backup job not found.', { statusCode: 404, code: 'NOT_FOUND' });
    }
    return sendSuccess(res, { message: 'Backup job retrieved.', data: r.rows[0] });
  } catch (err) {
    return next(err);
  }
});

const createBackupSchema = z.object({
  password: z.string().min(1).max(128),
  passphrase: z.string().max(128).optional().default(''),
});

router.post('/', validate({ body: createBackupSchema }), async (req, res, next) => {
  try {
    if (!env.backupEnabled) {
      throw new AppError('Database backup is disabled on this server.', {
        statusCode: 403,
        code: 'BACKUP_DISABLED',
      });
    }
    const payload = createBackupSchema.parse(req.body || {});
    await verifySuperAdminPassword(req.auth.userId, payload.password);

    if (!payload.passphrase && !env.backupEncryptionKey) {
      throw new AppError('Provide an encryption passphrase or configure BACKUP_ENCRYPTION_KEY on the server.', {
        statusCode: 400,
        code: 'BACKUP_KEY_REQUIRED',
      });
    }

    // Rate limit: max 3 backups per hour
    const rateRes = await query(
      `SELECT COUNT(*)::int AS c
       FROM db_backup_jobs
       WHERE job_type = 'backup'
         AND created_by = $1
         AND created_at >= NOW() - INTERVAL '1 hour'`,
      [req.auth.userId]
    );
    if ((rateRes.rows[0]?.c ?? 0) >= 3) {
      res.setHeader('Retry-After', '1800');
      throw new AppError('Backup rate limit reached (max 3 per hour). Please wait before creating another backup.', {
        statusCode: 429,
        code: 'TOO_MANY_ATTEMPTS',
      });
    }

    const ins = await query(
      `INSERT INTO db_backup_jobs (job_type, status, progress, stage, created_by, started_at)
       VALUES ('backup', 'running', 5, 'Starting logical export...', $1, NOW())
       RETURNING id`,
      [req.auth.userId]
    );
    const jobId = Number(ins.rows[0].id);

    // Run asynchronously so HTTP request returns immediately
    setImmediate(async () => {
      const tempPath = getBackupTempPath(jobId);
      try {
        const result = await createLogicalBackupBuffer({
          db: pool,
          passphrase: payload.passphrase,
          onProgress: (pct, stage) => {
            query(`UPDATE db_backup_jobs SET progress = $1, stage = $2 WHERE id = $3`, [pct, stage, jobId]).catch(() => {});
          },
        });
        await fs.writeFile(tempPath, result.encryptedBuf);
        await query(
          `UPDATE db_backup_jobs
           SET status = 'completed', progress = 100, stage = 'Backup ready for download',
               size_bytes = $1, checksum_sha256 = $2, latest_migration = $3,
               row_counts = $4::jsonb, finished_at = NOW()
           WHERE id = $5`,
          [result.sizeBytes, result.checksum, result.latestMigration, JSON.stringify(result.rowCounts), jobId]
        );
        await recordAuditLog({
          clientId: null,
          actorType: USER_ROLES.SUPER_ADMIN,
          actorId: req.auth.userId,
          action: 'DB_BACKUP_CREATED',
          entityType: 'db_backup_jobs',
          entityId: jobId,
          metadata: { sizeBytes: result.sizeBytes, checksum: result.checksum, latestMigration: result.latestMigration },
          req,
        });
      } catch (err) {
        await cleanupTempFile(tempPath);
        await query(
          `UPDATE db_backup_jobs SET status = 'failed', error_message = $1, finished_at = NOW() WHERE id = $2`,
          [String(err?.message || 'Backup failed').slice(0, 500), jobId]
        ).catch(() => {});
      }
    });

    return sendSuccess(res, {
      statusCode: 202,
      message: 'Backup job started.',
      data: { jobId },
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/:jobId/download', validate({ params: jobIdParamsSchema }), async (req, res, next) => {
  try {
    const jobId = Number(req.params.jobId);
    if (!Number.isInteger(jobId) || jobId <= 0) {
      throw new AppError('Invalid job ID.', { statusCode: 400, code: 'VALIDATION_ERROR' });
    }
    const r = await query(`SELECT id, status FROM db_backup_jobs WHERE id = $1 LIMIT 1`, [jobId]);
    if (r.rowCount === 0 || r.rows[0].status !== 'completed') {
      throw new AppError('Backup file is not ready.', { statusCode: 404, code: 'FILE_NOT_AVAILABLE' });
    }
    const tempPath = getBackupTempPath(jobId);
    const exists = await fs.access(tempPath).then(() => true).catch(() => false);
    if (!exists) {
      throw new AppError('Backup file expired or already downloaded.', { statusCode: 404, code: 'FILE_NOT_AVAILABLE' });
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="social-hub-backup-${jobId}.shbak"`);
    res.on('finish', () => {
      setTimeout(() => cleanupTempFile(tempPath), 5_000).unref();
    });
    return res.sendFile(tempPath);
  } catch (err) {
    return next(err);
  }
});

router.post('/restore/validate', uploadBackup.single('backupFile'), validateUpload({ kind: 'backup', required: false, field: 'backupFile' }), validate({ body: restoreValidateBodySchema }), async (req, res, next) => {
  const uploadedPath = req.file?.path;
  try {
    if (!env.backupRestoreEnabled) {
      await cleanupTempFile(uploadedPath);
      throw new AppError('Database restore is disabled on this server (BACKUP_RESTORE_ENABLED=false).', {
        statusCode: 403,
        code: 'RESTORE_DISABLED',
      });
    }
    if (!uploadedPath) {
      throw new AppError('Please upload a .shbak backup file.', { statusCode: 400, code: 'FILE_REQUIRED' });
    }
    const passphrase = String(req.body?.passphrase || '');
    const fileBuffer = await fs.readFile(uploadedPath);
    const validated = await validateBackupArchive({ fileBuffer, passphrase, db: pool });

    const restoreToken = crypto.randomUUID();
    restoreSessions.set(restoreToken, {
      filePath: uploadedPath,
      passphrase,
      userId: req.auth.userId,
      expiresAt: Date.now() + 10 * 60_000,
    });
    setTimeout(() => {
      const s = restoreSessions.get(restoreToken);
      if (s) {
        restoreSessions.delete(restoreToken);
        cleanupTempFile(s.filePath);
      }
    }, 10 * 60_000).unref();

    return sendSuccess(res, {
      message: 'Backup validated. Review row counts before confirming restore.',
      data: {
        restoreToken,
        latestMigration: validated.manifest.latestMigration,
        createdAt: validated.manifest.createdAt,
        tables: validated.preview,
      },
    });
  } catch (err) {
    await cleanupTempFile(uploadedPath);
    return next(err);
  }
});

const executeRestoreSchema = z.object({
  restoreToken: z.string().uuid(),
  password: z.string().min(1).max(128),
  confirmPhrase: z.string().trim().min(1),
});

function requireRestoreEnabled(_req, _res, next) {
  if (!env.backupRestoreEnabled) {
    return next(
      new AppError('Database restore is disabled on this server (BACKUP_RESTORE_ENABLED=false).', {
        statusCode: 403,
        code: 'RESTORE_DISABLED',
      })
    );
  }
  return next();
}

router.post('/restore/execute', requireRestoreEnabled, validate({ body: executeRestoreSchema }), async (req, res, next) => {
  try {
    if (!env.backupRestoreEnabled) {
      throw new AppError('Database restore is disabled on this server (BACKUP_RESTORE_ENABLED=false).', {
        statusCode: 403,
        code: 'RESTORE_DISABLED',
      });
    }
    const payload = executeRestoreSchema.parse(req.body || {});
    if (payload.confirmPhrase !== 'RESTORE') {
      throw new AppError('Type RESTORE to confirm database replacement.', {
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        field: 'confirmPhrase',
      });
    }
    await verifySuperAdminPassword(req.auth.userId, payload.password);

    const session = restoreSessions.get(payload.restoreToken);
    if (!session || session.userId !== req.auth.userId || session.expiresAt < Date.now()) {
      throw new AppError('Restore validation session expired. Please validate the file again.', {
        statusCode: 400,
        code: 'RESTORE_SESSION_EXPIRED',
      });
    }
    restoreSessions.delete(payload.restoreToken);

    // Mandatory safety backup BEFORE replacing anything
    const safetyIns = await query(
      `INSERT INTO db_backup_jobs (job_type, status, progress, stage, created_by, started_at)
       VALUES ('backup', 'running', 10, 'Creating pre-restore safety backup...', $1, NOW())
       RETURNING id`,
      [req.auth.userId]
    );
    const safetyBackupJobId = Number(safetyIns.rows[0].id);
    const safetyPath = getBackupTempPath(safetyBackupJobId);
    try {
      const safety = await createLogicalBackupBuffer({ db: pool, passphrase: session.passphrase });
      await fs.writeFile(safetyPath, safety.encryptedBuf);
      await query(
        `UPDATE db_backup_jobs
         SET status = 'completed', progress = 100, stage = 'Safety backup ready',
             size_bytes = $1, checksum_sha256 = $2, latest_migration = $3,
             row_counts = $4::jsonb, finished_at = NOW()
         WHERE id = $5`,
        [safety.sizeBytes, safety.checksum, safety.latestMigration, JSON.stringify(safety.rowCounts), safetyBackupJobId]
      );
    } catch (err) {
      await cleanupTempFile(safetyPath);
      await cleanupTempFile(session.filePath);
      await query(
        `UPDATE db_backup_jobs SET status = 'failed', error_message = $1, finished_at = NOW() WHERE id = $2`,
        [String(err?.message || 'Safety backup failed'), safetyBackupJobId]
      ).catch(() => {});
      throw new AppError('Restore aborted because mandatory pre-restore safety backup failed.', {
        statusCode: 500,
        code: 'SAFETY_BACKUP_FAILED',
      });
    }

    const restoreIns = await query(
      `INSERT INTO db_backup_jobs (job_type, status, progress, stage, created_by, started_at)
       VALUES ('restore', 'running', 10, 'Entering maintenance mode...', $1, NOW())
       RETURNING id`,
      [req.auth.userId]
    );
    const restoreJobId = Number(restoreIns.rows[0].id);

    setImmediate(async () => {
      setMaintenanceMode(true);
      try {
        const fileBuffer = await fs.readFile(session.filePath);
        const validated = await validateBackupArchive({ fileBuffer, passphrase: session.passphrase, db: pool });
        await executeLogicalRestore({
          db: pool,
          parsedArchive: validated,
          onProgress: (pct, stage) => {
            query(`UPDATE db_backup_jobs SET progress = $1, stage = $2 WHERE id = $3`, [pct, stage, restoreJobId]).catch(() => {});
          },
        });
        invalidateAuthContext();
        await query(
          `UPDATE db_backup_jobs SET status = 'completed', progress = 100, stage = 'Restore completed', finished_at = NOW() WHERE id = $1`,
          [restoreJobId]
        ).catch(() => {});
        await recordAuditLog({
          clientId: null,
          actorType: USER_ROLES.SUPER_ADMIN,
          actorId: req.auth.userId,
          action: 'DB_RESTORE_COMPLETED',
          entityType: 'db_backup_jobs',
          entityId: restoreJobId,
          metadata: { safetyBackupJobId, latestMigration: validated.manifest.latestMigration },
          req,
        });
      } catch (err) {
        await query(
          `UPDATE db_backup_jobs SET status = 'failed', error_message = $1, finished_at = NOW() WHERE id = $2`,
          [String(err?.message || 'Restore failed').slice(0, 500), restoreJobId]
        ).catch(() => {});
      } finally {
        setMaintenanceMode(false);
        await cleanupTempFile(session.filePath);
      }
    });

    return sendSuccess(res, {
      statusCode: 202,
      message: 'Safety backup created and database restore started.',
      data: { jobId: restoreJobId, safetyBackupJobId },
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
