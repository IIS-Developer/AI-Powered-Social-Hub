import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { idParamSchema, MODULE_KEYS, PERMISSIONS } from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import { fetchBufferFromUrl } from '../../config/cloudinary.js';
import { env } from '../../config/env.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { assertClientLimit } from '../../middlewares/limit.middleware.js';
import { requireModule, requirePermission } from '../../middlewares/permission.middleware.js';
import { requireTenant } from '../../middlewares/tenant.middleware.js';
import { listQuerySchema, validate, validateUpload } from '../../middlewares/validate.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { AppError } from '../../utils/appError.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { detectMobileColumn, detectSpreadsheetHeaderRow, extractCellText, loadSpreadsheetWorksheet } from '../../utils/spreadsheet.js';
import { enqueueJob, QUEUE_NAMES } from '../../queues/queueFactory.js';
import { idempotency } from '../../middlewares/idempotency.middleware.js';
import {
  buildUniquePdfFilename,
  loadTemplateForGeneration,
  processBulkPdfGeneration,
  sanitizePdfFilenameBase,
} from './pdfGenerate.processor.js';
import { renderPersonalizedPdf } from './pdfRenderer.service.js';

const router = Router();
const uploadExcel = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

const previewSchema = z.object({
  templateId: z.coerce.number().int().positive(),
  rowData: z.record(z.any()).default({}),
  columnMapping: z.record(z.string()).default({}),
  mappingsOverride: z.array(z.any()).optional(),
});

const bulkGenerateSchema = z.object({
  templateId: z.coerce.number().int().positive(),
  sourceType: z.enum(['excel_import', 'contact_group', 'manual_single']).default('excel_import'),
  contactGroupId: z.coerce.number().int().positive().optional(),
  rows: z.array(z.record(z.any())).max(5000).optional(),
  columnMapping: z.record(z.string()).default({}),
  mappingsOverride: z.array(z.any()).optional(),
  filenamePattern: z.string().trim().max(120).optional(),
});

const renameDocumentSchema = z.object({
  filename: z.string().trim().min(1).max(160),
});

async function loadStoredPdfBuffer(fileRow) {
  if (fileRow?.storage_provider === 'cloudinary') {
    return fetchBufferFromUrl(fileRow.relative_path);
  }
  return fs.readFile(path.join(env.storageRoot, fileRow.relative_path));
}


/**
 * @openapi
 * /pdf/excel/parse:
 *   post:
 *     tags: [PDF]
 *     summary: Parse an uploaded Excel (.xlsx) file and return headers + rows for automatic template population
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Parsed Excel columns and rows
 */
// /pdf/excel/parse is a shared spreadsheet utility used by Campaigns Excel
// upload, Template Studio field mapping, and Contacts import — it must NOT be
// gated on pdf_generation:add alone. Any workspace module that consumes Excel
// data plus the matching user permission is sufficient.
const EXCEL_PARSE_MODULES = [
  MODULE_KEYS.PDF_GENERATION,
  MODULE_KEYS.PDF_TEMPLATES,
  MODULE_KEYS.CAMPAIGNS,
  MODULE_KEYS.CONTACTS,
];
const EXCEL_PARSE_PERMISSIONS = [
  PERMISSIONS.PDF_GENERATION_ADD,
  PERMISSIONS.PDF_TEMPLATES_EDIT,
  PERMISSIONS.CAMPAIGNS_ADD,
  PERMISSIONS.CONTACTS_IMPORT,
];

function requireExcelParseAccess(req, _res, next) {
  if (!req.auth) {
    return next(new AppError('Authentication required.', { statusCode: 401, code: 'UNAUTHORIZED' }));
  }
  if (req.auth.role === 'super_admin') return next();
  const moduleOk = EXCEL_PARSE_MODULES.some((m) => (req.auth.enabledModules || []).includes(m));
  const permOk = EXCEL_PARSE_PERMISSIONS.some((p) => (req.auth.permissions || []).includes(p));
  if (!moduleOk || !permOk) {
    return next(
      new AppError("You don't have permission to upload Excel files. Contact your workspace administrator to request access.", {
        statusCode: 403,
        code: 'FORBIDDEN_PERMISSION',
      })
    );
  }
  return next();
}

const excelParseOptionsSchema = z.object({
  headerRow: z.coerce.number().int().min(1).max(100).optional(),
}).passthrough();
const excelSampleBodySchema = z.object({
  fieldKeys: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
}).passthrough();
const documentsListQuerySchema = listQuerySchema(['id', 'created_at', 'status'], 'id');

router.post(
  '/excel/parse',
  authenticate,
  requireTenant,
  requireExcelParseAccess,
  uploadExcel.single('file'),
  validateUpload({ kind: 'excel', required: false }),
  validate({ body: excelParseOptionsSchema, query: excelParseOptionsSchema }),
  async (req, res, next) => {
    try {
      if (!req.file) {
        throw new AppError('Please upload an Excel (.xlsx) or CSV (.csv) file.', { statusCode: 400, code: 'FILE_REQUIRED' });
      }

      const rawHeaderRow = req.body?.headerRow ?? req.query?.headerRow;
      let headerRowOverride = null;
      if (rawHeaderRow !== undefined && rawHeaderRow !== null && rawHeaderRow !== '') {
        headerRowOverride = z.coerce.number().int().min(1).max(100).parse(rawHeaderRow);
      }

      const sheet = await loadSpreadsheetWorksheet(req.file.buffer, req.file.originalname);
      const detected = detectSpreadsheetHeaderRow(sheet, { headerRowOverride });
      if (!detected || sheet.rowCount <= detected.headerRowNumber) {
        throw new AppError('Uploaded Excel file has no data rows.', { statusCode: 400, code: 'EMPTY_EXCEL_FILE' });
      }

      const { headerRowNumber, detectedAutomatically, skippedRows, columns, colIndexes } = detected;

      const rows = [];
      for (let r = headerRowNumber + 1; r <= sheet.rowCount; r += 1) {
        const row = sheet.getRow(r);
        const obj = {};
        let hasData = false;
        colIndexes.forEach(({ colNumber, headerName }) => {
          const val = extractCellText(row.getCell(colNumber));
          if (val) hasData = true;
          obj[headerName] = val;
        });
        if (hasData) {
          rows.push({ _rowNumber: r, ...obj });
        }
      }

      if (rows.length === 0) {
        throw new AppError('Uploaded Excel file has no data rows.', { statusCode: 400, code: 'EMPTY_EXCEL_FILE' });
      }

      const mobileColumn = detectMobileColumn(colIndexes, rows);

      return sendSuccess(res, {
        message: `Parsed ${rows.length} rows from Excel.`,
        data: {
          filename: req.file.originalname,
          columns,
          headers: columns,
          headerRow: headerRowNumber,
          detectedAutomatically,
          skippedRows,
          mobileColumn,
          rowCount: rows.length,
          sampleRows: rows.slice(0, 5),
          rows,
        },
      });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /pdf/excel/sample:
 *   post:
 *     tags: [PDF]
 *     summary: Generate a downloadable sample Excel (.xlsx) matching placed template fields
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Excel .xlsx download
 */
router.post(
  '/excel/sample',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_GENERATION),
  requirePermission(PERMISSIONS.PDF_GENERATION_VIEW),
  validate({ body: excelSampleBodySchema }),
  async (req, res, next) => {
    try {
      const fieldKeys = Array.isArray(req.body?.fieldKeys) && req.body.fieldKeys.length > 0
        ? req.body.fieldKeys
        : ['guest_name', 'mobile_number', 'booth_number', 'voting_location'];

      const { default: ExcelJS } = await import('exceljs');
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('TemplateData');
      sheet.columns = fieldKeys.map((k) => ({ header: String(k), key: String(k), width: 24 }));
      sheet.getRow(1).font = { bold: true };

      const sampleRows = [
        {
          guest_name: 'Rajesh Patel',
          voter_name: 'Rajesh Patel',
          mobile_number: '9876543210',
          booth_number: 'Booth 12',
          voting_location: 'Model School A',
          custom_note: 'Front Row Pass',
        },
        {
          guest_name: 'Neha Desai',
          voter_name: 'Neha Desai',
          mobile_number: '9876543211',
          booth_number: 'Booth 15',
          voting_location: 'Community Hall B',
          custom_note: 'VIP Table #4',
        },
        {
          guest_name: 'Amit Shah',
          voter_name: 'Amit Shah',
          mobile_number: '9876543212',
          booth_number: 'Booth 08',
          voting_location: 'Civic Center Wing C',
          custom_note: 'Family of 3',
        },
      ];

      sampleRows.forEach((sample) => {
        const rowObj = {};
        fieldKeys.forEach((k) => {
          rowObj[k] = sample[k] || `${k} Example`;
        });
        sheet.addRow(rowObj);
      });

      const buffer = await workbook.xlsx.writeBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="template-recipients-sample.xlsx"');
      return res.send(Buffer.from(buffer));
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /pdf/generate/preview:
 *   post:
 *     tags: [PDF]
 *     summary: Generate a single personalized test PDF from template + Excel row or manual details
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Generated PDF binary stream
 */
router.post(
  '/generate/preview',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_GENERATION),
  requirePermission(PERMISSIONS.PDF_GENERATION_ADD),
  validate({ body: previewSchema }),
  async (req, res, next) => {
    try {
      const payload = previewSchema.parse(req.body);
      const { tpl, mappings, templateBytes } = await loadTemplateForGeneration(req.tenantId, payload.templateId);
      const effectiveMappings = Array.isArray(payload.mappingsOverride) && payload.mappingsOverride.length > 0
        ? payload.mappingsOverride
        : mappings;

      const { pdfBytes } = await renderPersonalizedPdf({
        templateBytes,
        mappings: effectiveMappings,
        rowData: payload.rowData,
        columnMapping: payload.columnMapping,
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="preview-${tpl.id}.pdf"`);
      return res.send(pdfBytes);
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /pdf/generate/bulk:
 *   post:
 *     tags: [PDF]
 *     summary: Enqueue bulk personalized PDF generation job in background queue
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       202:
 *         description: Bulk PDF generation queued
 */
router.post(
  '/generate/bulk',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_GENERATION),
  requirePermission(PERMISSIONS.PDF_GENERATION_ADD),
  idempotency({ ttl: 86400 }),
  validate({ body: bulkGenerateSchema }),
  async (req, res, next) => {
    try {
      const payload = bulkGenerateSchema.parse(req.body);
      let effectiveRows = payload.rows || [];

      if (payload.sourceType === 'contact_group' && payload.contactGroupId) {
        const contactsRes = await query(
          `SELECT ct.id, ct.full_name, ct.mobile_number, ct.email, ct.custom_data
           FROM contact_group_members cgm
           JOIN contacts ct ON ct.id = cgm.contact_id
           WHERE cgm.client_id = $1 AND cgm.group_id = $2 AND ct.deleted_at IS NULL AND ct.is_active = TRUE AND ct.is_opted_out = FALSE
           ORDER BY ct.id ASC`,
          [req.tenantId, payload.contactGroupId]
        );
        effectiveRows = contactsRes.rows.map((c) => ({
          contactId: Number(c.id),
          full_name: c.full_name,
          mobile_number: c.mobile_number,
          email: c.email,
          ...(c.custom_data || {}),
        }));
      }

      if (!effectiveRows.length) {
        throw new AppError('No eligible rows or contacts found to generate PDFs.', { statusCode: 400, code: 'EMPTY_GENERATION_SOURCE' });
      }

      await assertClientLimit(req, 'monthly_pdfs', effectiveRows.length);
      await assertClientLimit(req, 'storage_mb', 1);

      const { tpl } = await loadTemplateForGeneration(req.tenantId, payload.templateId);

      const jobInsert = await query(
        `INSERT INTO pdf_generation_jobs (client_id, pdf_template_id, pdf_template_version_id, source_type, contact_group_id, status, total_count, created_by, started_at)
         VALUES ($1, $2, $3, $4, $5, 'processing', $6, $7, NOW())
         RETURNING id`,
        [req.tenantId, tpl.id, tpl.current_version_id, payload.sourceType, payload.contactGroupId || null, effectiveRows.length, req.auth.userId]
      );
      const jobId = Number(jobInsert.rows[0].id);

      const jobPayload = {
        jobId,
        tenantId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        templateId: payload.templateId,
        effectiveRows,
        columnMapping: payload.columnMapping || {},
        mappingsOverride: payload.mappingsOverride || null,
        filenamePattern: payload.filenamePattern || '',
      };

      const queueInfo = await enqueueJob({
        queueName: QUEUE_NAMES.PDF_GENERATE,
        jobName: `pdf-gen-${jobId}`,
        payload: jobPayload,
        fallbackRunner: processBulkPdfGeneration,
      });

      return sendSuccess(res, {
        statusCode: 202,
        message: `Queued generation of ${effectiveRows.length} personalized PDFs.`,
        data: {
          ...queueInfo,
          jobId,
          status: 'processing',
          totalCount: effectiveRows.length,
          completedCount: 0,
          failedCount: 0,
        },
      });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /pdf/jobs/{id}:
 *   get:
 *     tags: [PDF]
 *     summary: Get PDF generation job progress and generated document list
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Job status }
 * /pdf/documents:
 *   get:
 *     tags: [PDF]
 *     summary: List generated personalized PDFs for the active tenant
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Generated documents }
 * /pdf/documents/{id}/download:
 *   get:
 *     tags: [PDF]
 *     summary: Download a single generated personalized PDF
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: PDF binary download }
 * /pdf/jobs/{id}/download-all:
 *   get:
 *     tags: [PDF]
 *     summary: Download all generated PDFs in a job as a ZIP archive
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: ZIP download }
 */
router.get(
  '/jobs/:id',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_GENERATION),
  requirePermission(PERMISSIONS.PDF_GENERATION_VIEW),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const jobId = Number(req.params.id);
      const jobRes = await query(
        `SELECT * FROM pdf_generation_jobs WHERE id = $1 AND client_id = $2`,
        [jobId, req.tenantId]
      );
      if (jobRes.rowCount === 0) {
        throw new AppError('Generation job not found.', { statusCode: 404, code: 'JOB_NOT_FOUND' });
      }
      const docsRes = await query(
        `SELECT gd.id, gd.contact_id, gd.rendered_values, gd.status, gd.error_message, gd.created_at,
                fs.original_filename AS filename, fs.size_bytes
         FROM generated_documents gd
         LEFT JOIN file_storage fs ON fs.id = gd.file_storage_id
         WHERE gd.pdf_generation_job_id = $1 AND gd.client_id = $2
         ORDER BY gd.id ASC`,
        [jobId, req.tenantId]
      );
      return sendSuccess(res, {
        message: 'Generation job status retrieved.',
        data: { ...jobRes.rows[0], documents: docsRes.rows },
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  '/documents',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_GENERATION),
  requirePermission(PERMISSIONS.PDF_GENERATION_VIEW),
  validate({ query: documentsListQuerySchema }),
  async (req, res, next) => {
    try {
      const docsRes = await query(
        `SELECT gd.id, gd.pdf_generation_job_id, gd.pdf_template_id, pt.name AS template_name,
                gd.contact_id, gd.rendered_values, gd.status, gd.created_at,
                fs.original_filename AS filename, fs.size_bytes
         FROM generated_documents gd
         JOIN pdf_templates pt ON pt.id = gd.pdf_template_id
         LEFT JOIN file_storage fs ON fs.id = gd.file_storage_id
         WHERE gd.client_id = $1
         ORDER BY gd.id DESC LIMIT 200`,
        [req.tenantId]
      );
      return sendSuccess(res, { message: 'Generated documents retrieved.', data: docsRes.rows });
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  '/documents/:id/download',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_GENERATION),
  requirePermission(PERMISSIONS.PDF_GENERATION_EXPORT),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const docRes = await query(
        `SELECT fs.storage_provider, fs.relative_path, fs.original_filename
         FROM generated_documents gd
         JOIN file_storage fs ON fs.id = gd.file_storage_id
         WHERE gd.id = $1 AND gd.client_id = $2 AND gd.status = 'generated'`,
        [Number(req.params.id), req.tenantId]
      );
      if (docRes.rowCount === 0) {
        throw new AppError('Generated PDF not found.', { statusCode: 404, code: 'DOCUMENT_NOT_FOUND' });
      }
      let bytes;
      try {
        bytes = await loadStoredPdfBuffer(docRes.rows[0]);
      } catch (err) {
        if (err?.code === 'ENOENT') {
          throw new AppError('Generated PDF file is missing from storage.', { statusCode: 404, code: 'FILE_NOT_AVAILABLE' });
        }
        throw err;
      }
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${docRes.rows[0].original_filename}"`);
      return res.send(bytes);
    } catch (err) {
      return next(err);
    }
  }
);

router.patch(
  '/documents/:id/rename',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_GENERATION),
  requirePermission(PERMISSIONS.PDF_GENERATION_ADD),
  validate({ params: idParamSchema, body: renameDocumentSchema }),
  async (req, res, next) => {
    try {
      const docId = Number(req.params.id);
      if (!Number.isInteger(docId) || docId <= 0) {
        throw new AppError('Invalid document ID.', { statusCode: 400, code: 'INVALID_DOCUMENT_ID' });
      }
      const payload = renameDocumentSchema.parse(req.body);
      const rawStripped = String(payload.filename || '').replace(/[\\/\0\r\n\t]/g, '').replace(/\.pdf$/i, '').trim();
      if (!rawStripped) {
        throw new AppError('Please enter a valid filename.', { statusCode: 400, code: 'INVALID_FILENAME' });
      }
      const cleanFilename = `${sanitizePdfFilenameBase(rawStripped)}.pdf`;

      const updated = await query(
        `UPDATE file_storage fs
         SET original_filename = $1
         FROM generated_documents gd
         WHERE gd.file_storage_id = fs.id
           AND gd.id = $2
           AND gd.client_id = $3
         RETURNING gd.id, fs.original_filename AS filename`,
        [cleanFilename, docId, req.tenantId]
      );
      if (updated.rowCount === 0) {
        throw new AppError('Generated PDF not found.', { statusCode: 404, code: 'DOCUMENT_NOT_FOUND' });
      }
      return sendSuccess(res, {
        message: 'PDF renamed.',
        data: { id: Number(updated.rows[0].id), filename: updated.rows[0].filename },
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  '/jobs/:id/download-all',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_GENERATION),
  requirePermission(PERMISSIONS.PDF_GENERATION_EXPORT),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const jobId = Number(req.params.id);
      const docsRes = await query(
        `SELECT fs.storage_provider, fs.relative_path, fs.original_filename
         FROM generated_documents gd
         JOIN file_storage fs ON fs.id = gd.file_storage_id
         WHERE gd.pdf_generation_job_id = $1 AND gd.client_id = $2 AND gd.status = 'generated'`,
        [jobId, req.tenantId]
      );
      if (docsRes.rowCount === 0) {
        throw new AppError('No generated PDFs found for this job.', { statusCode: 404, code: 'JOB_EMPTY' });
      }

      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      const usedZipNames = new Set();
      for (const row of docsRes.rows) {
        try {
          const bytes = await loadStoredPdfBuffer(row);
          const zipName = buildUniquePdfFilename(row.original_filename, usedZipNames);
          zip.file(zipName, bytes);
        } catch (err) {
          if (err?.code === 'ENOENT') {
            throw new AppError('One or more generated PDF files are missing from storage.', {
              statusCode: 404,
              code: 'FILE_NOT_AVAILABLE',
            });
          }
          throw err;
        }
      }
      const zipBuffer = await zip.generateAsync({ type: 'nodebuffer' });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="generated-pdfs-job-${jobId}.zip"`);
      return res.send(zipBuffer);
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
