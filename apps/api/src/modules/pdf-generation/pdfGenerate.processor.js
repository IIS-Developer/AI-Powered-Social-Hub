import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { query, withTransaction } from '../../config/db.js';
import {
  fetchBufferFromUrl,
  isCloudinaryEnabled,
  uploadRawBuffer,
} from '../../config/cloudinary.js';
import { env } from '../../config/env.js';
import { emitToClient } from '../../config/socket.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { AppError } from '../../utils/appError.js';
import { digitsOnly, phoneLookupKeys } from '../../utils/phone.js';
import { z } from 'zod';
import { positiveIdSchema } from '@social-hub/shared';
import { validateJobPayload } from '../../middlewares/validate.middleware.js';
import { renderPersonalizedPdf } from './pdfRenderer.service.js';

const pdfGenerateJobSchema = z.object({
  jobId: positiveIdSchema,
  tenantId: positiveIdSchema,
  templateId: positiveIdSchema,
  effectiveRows: z.array(z.record(z.any())).min(1, 'effectiveRows cannot be empty'),
  actorType: z.string().min(1).max(32).default('system'),
  actorId: z.coerce.number().int().min(1).nullable().optional(),
  columnMapping: z.record(z.any()).optional(),
  mappingsOverride: z.array(z.any()).nullable().optional(),
  filenamePattern: z.string().max(180).optional(),
});

export function sanitizePdfFilenameBase(raw) {
  let s = String(raw || '')
    .replace(/[\0\r\n\t]/g, ' ')
    .replace(/[\\/]+/g, '-')
    .trim();
  while (/\.pdf$/i.test(s)) {
    s = s.slice(0, -4).trim();
  }
  s = s
    .replace(/[^a-zA-Z0-9._ -]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 80);
  return s || 'document';
}

export function buildUniquePdfFilename(baseName, usedNames = null) {
  const cleanBase = sanitizePdfFilenameBase(baseName);
  let candidate = `${cleanBase}.pdf`;
  if (!usedNames) return candidate;
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const trimmedBase = cleanBase.slice(0, Math.max(1, 80 - String(suffix).length - 1));
    candidate = `${trimmedBase}-${suffix}.pdf`;
    suffix += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function lookupRowValue(rowData = {}, renderedValues = {}, columnMapping = {}, key = '') {
  const k = String(key || '').trim();
  if (!k) return undefined;
  const norm = (str) =>
    String(str || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  const targetNorm = norm(k);

  for (const src of [renderedValues, rowData]) {
    if (!src || typeof src !== 'object') continue;
    if (src[k] !== undefined && src[k] !== null && String(src[k]).trim() !== '') {
      return src[k];
    }
    for (const [entryKey, entryVal] of Object.entries(src)) {
      if (entryKey.startsWith('_')) continue;
      if (entryKey.toLowerCase() === k.toLowerCase() || norm(entryKey) === targetNorm) {
        if (entryVal !== undefined && entryVal !== null && String(entryVal).trim() !== '') {
          return entryVal;
        }
      }
    }
  }
  const mappedCol = columnMapping?.[k] || columnMapping?.[targetNorm];
  if (mappedCol && rowData?.[mappedCol] !== undefined && rowData[mappedCol] !== null) {
    return rowData[mappedCol];
  }
  return undefined;
}

export function resolvePdfFilename({ pattern = '', rowData = {}, renderedValues = {}, columnMapping = {}, rowIndex = 1, usedNames = null } = {}) {
  let base = '';
  const trimmedPattern = String(pattern || '').trim();
  if (trimmedPattern) {
    const resolved = trimmedPattern.replace(/\{([a-zA-Z0-9_ .-]+)\}/g, (_m, key) => {
      const val = lookupRowValue(rowData, renderedValues, columnMapping, key);
      return val !== undefined && val !== null ? String(val).trim() : '';
    });
    const cleaned = resolved.replace(/[._-]+/g, (m) => m[0]).replace(/^[._-]+|[._-]+$/g, '').trim();
    if (cleaned) base = cleaned;
  }

  if (!base) {
    base = String(
      lookupRowValue(rowData, renderedValues, columnMapping, 'full_name') ??
        lookupRowValue(rowData, renderedValues, columnMapping, 'first_name') ??
        lookupRowValue(rowData, renderedValues, columnMapping, 'guest_name') ??
        lookupRowValue(rowData, renderedValues, columnMapping, 'voter_name') ??
        lookupRowValue(rowData, renderedValues, columnMapping, 'name') ??
        `recipient-${rowIndex}`
    );
  }

  return buildUniquePdfFilename(base, usedNames);
}

export async function loadTemplateForGeneration(clientId, templateId) {
  const tplRes = await query(
    `SELECT pt.id, pt.name, pt.current_version_id, fs.storage_provider, fs.relative_path
     FROM pdf_templates pt
     JOIN pdf_template_versions ptv ON ptv.id = pt.current_version_id
     JOIN file_storage fs ON fs.id = ptv.file_storage_id
     WHERE pt.id = $1 AND pt.client_id = $2 AND pt.deleted_at IS NULL`,
    [templateId, clientId]
  );
  if (tplRes.rowCount === 0) {
    throw new AppError('PDF template not found for this client.', { statusCode: 404, code: 'TEMPLATE_NOT_FOUND' });
  }
  const tpl = tplRes.rows[0];
  const mappingsRes = await query(
    `SELECT * FROM pdf_field_mappings
     WHERE client_id = $1 AND pdf_template_id = $2 AND pdf_template_version_id = $3 AND is_active = TRUE
     ORDER BY page_number ASC, id ASC`,
    [clientId, tpl.id, tpl.current_version_id]
  );
  let templateBytes;
  try {
    templateBytes =
      tpl.storage_provider === 'cloudinary'
        ? await fetchBufferFromUrl(tpl.relative_path)
        : await fs.readFile(path.join(env.storageRoot, tpl.relative_path));
  } catch (err) {
    if (err?.code === 'ENOENT') {
      throw new AppError('Template PDF file is missing from storage.', { statusCode: 404, code: 'FILE_NOT_FOUND' });
    }
    throw err;
  }
  return { tpl, mappings: mappingsRes.rows, templateBytes };
}

export async function processBulkPdfGeneration(rawJob) {
  const {
    jobId,
    tenantId,
    actorType = 'system',
    actorId = null,
    templateId,
    effectiveRows,
    columnMapping = {},
    mappingsOverride = null,
    filenamePattern = '',
  } = validateJobPayload(pdfGenerateJobSchema, rawJob, 'pdfGenerate');
  try {
    const { tpl, mappings, templateBytes } = await loadTemplateForGeneration(tenantId, templateId);
  const effectiveMappings =
    Array.isArray(mappingsOverride) && mappingsOverride.length > 0 ? mappingsOverride : mappings;

  const useCloudinary = isCloudinaryEnabled();
  const relDir = path.join('clients', String(tenantId), 'generated', String(jobId));
  if (!useCloudinary) {
    const absDir = path.join(env.storageRoot, relDir);
    await fs.mkdir(absDir, { recursive: true });
  }

  const contactsLookupRes = await query(
    `SELECT id, mobile_number FROM contacts WHERE client_id = $1 AND deleted_at IS NULL`,
    [tenantId]
  );
  const contactByMobile = new Map();
  contactsLookupRes.rows.forEach((ct) => {
    const digits = digitsOnly(ct.mobile_number);
    if (digits) {
      for (const key of phoneLookupKeys(digits)) {
        contactByMobile.set(key, Number(ct.id));
      }
    }
  });

  let completedCount = 0;
  let failedCount = 0;
  const totalCount = effectiveRows.length;
  const usedFilenames = new Set();

  await emitToClient(tenantId, 'pdf:job:progress', {
    jobId,
    completed: 0,
    failed: 0,
    total: totalCount,
    status: 'processing',
  });

  const BATCH_SIZE = 1;
  for (let i = 0; i < effectiveRows.length; i += BATCH_SIZE) {
    const slice = effectiveRows.slice(i, i + BATCH_SIZE);
    for (let j = 0; j < slice.length; j += 1) {
      const rowIndex = i + j + 1;
      const rowData = slice[j];
      try {
        let { pdfBytes, renderedValues } = await renderPersonalizedPdf({
          templateBytes,
          mappings: effectiveMappings,
          rowData,
          columnMapping,
        });

        const filename = resolvePdfFilename({
          pattern: filenamePattern,
          rowData,
          renderedValues,
          columnMapping,
          rowIndex,
          usedNames: usedFilenames,
        });
        const sha256 = crypto.createHash('sha256').update(pdfBytes).digest('hex');

        let resolvedContactId = rowData.contactId ? Number(rowData.contactId) : null;
        const rawMob =
          rowData[columnMapping?.mobile_number] ??
          rowData.mobile_number ??
          rowData.mobile ??
          rowData.phone ??
          rowData.phone_number ??
          rowData.whatsapp ??
          rowData.whatsapp_number ??
          rowData.Phone ??
          rowData.Mobile ??
          '';
        const mobDigits = digitsOnly(rawMob);
        if (mobDigits && !renderedValues._recipient_mobile) {
          renderedValues._recipient_mobile = mobDigits;
        }
        if (!resolvedContactId && mobDigits) {
          resolvedContactId = phoneLookupKeys(mobDigits)
            .map((k) => contactByMobile.get(k))
            .find((id) => id != null) || null;
        }

        let storageProvider = 'local';
        let bucketOrRoot = 'storage';
        let relativePath;
        if (useCloudinary) {
          const safeBaseName = sanitizePdfFilenameBase(filename);
          const contactTag = resolvedContactId || rowIndex;
          const uploaded = await uploadRawBuffer({
            buffer: pdfBytes,
            folder: `socialhub/clients/${tenantId}/generated/${jobId}`,
            publicId: `${safeBaseName}-${contactTag}.pdf`,
          });
          storageProvider = 'cloudinary';
          bucketOrRoot = uploaded.publicId;
          relativePath = uploaded.secureUrl;
        } else {
          relativePath = path.join(relDir, filename);
          await fs.writeFile(path.join(env.storageRoot, relativePath), pdfBytes);
        }

        await withTransaction(async (tx) => {
          const fsRes = await tx.query(
            `INSERT INTO file_storage (client_id, storage_provider, bucket_or_root, relative_path, original_filename, mime_type, size_bytes, sha256, is_private, uploaded_by)
             VALUES ($1, $2, $3, $4, $5, 'application/pdf', $6, $7, TRUE, $8)
             RETURNING id`,
            [tenantId, storageProvider, bucketOrRoot, relativePath, filename, pdfBytes.length, sha256, actorId]
          );

          await tx.query(
            `INSERT INTO generated_documents (client_id, pdf_generation_job_id, pdf_template_id, contact_id, file_storage_id, rendered_values, status)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'generated')`,
            [
              tenantId,
              jobId,
              tpl.id,
              resolvedContactId,
              Number(fsRes.rows[0].id),
              JSON.stringify(renderedValues),
            ]
          );
        });
        pdfBytes = null;

        completedCount += 1;
      } catch (rowErr) {
        failedCount += 1;
        const safeErrMsg = String(rowErr?.message || 'Failed to render PDF for this row.').slice(0, 300);
        await query(
          `INSERT INTO generated_documents (client_id, pdf_generation_job_id, pdf_template_id, rendered_values, status, error_message)
           VALUES ($1, $2, $3, $4::jsonb, 'failed', $5)`,
          [tenantId, jobId, tpl.id, JSON.stringify(rowData), safeErrMsg]
        );
      }
    }

    await query(
      `UPDATE pdf_generation_jobs SET completed_count = $1, failed_count = $2 WHERE id = $3 AND client_id = $4`,
      [completedCount, failedCount, jobId, tenantId]
    );

    await emitToClient(tenantId, 'pdf:job:progress', {
      jobId,
      completed: completedCount,
      failed: failedCount,
      total: totalCount,
      status: 'processing',
    });
  }

  const finalStatus = failedCount === 0 ? 'completed' : completedCount === 0 ? 'failed' : 'partial';
  await query(
    `UPDATE pdf_generation_jobs
     SET status = $1, completed_count = $2, failed_count = $3, completed_at = NOW()
     WHERE id = $4 AND client_id = $5`,
    [finalStatus, completedCount, failedCount, jobId, tenantId]
  );

  await emitToClient(tenantId, 'pdf:job:progress', {
    jobId,
    completed: completedCount,
    failed: failedCount,
    total: totalCount,
    status: finalStatus,
  });

  await recordAuditLog({
    clientId: tenantId,
    actorType,
    actorId,
    action: 'PDF_BULK_GENERATED',
    entityType: 'pdf_generation_job',
    entityId: jobId,
    metadata: { templateId: tpl.id, totalCount, completedCount, failedCount },
  });

  return { jobId, status: finalStatus, totalCount, completedCount, failedCount };
  } catch (jobErr) {
    const safeReason = String(jobErr?.message || 'PDF generation job failed.').slice(0, 300);
    await query(
      `UPDATE pdf_generation_jobs
       SET status = 'failed', failure_reason = $1, completed_at = NOW()
       WHERE id = $2 AND client_id = $3`,
      [safeReason, jobId, tenantId]
    ).catch(() => {});
    await emitToClient(tenantId, 'pdf:job:progress', {
      jobId,
      completed: 0,
      failed: 0,
      total: effectiveRows?.length || 0,
      status: 'failed',
      failureReason: safeReason,
    }).catch(() => {});
    throw jobErr;
  }
}
