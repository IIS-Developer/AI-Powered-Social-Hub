import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { idParamSchema, MODULE_KEYS, PERMISSIONS, positiveIdSchema } from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import {
  deleteRawAsset,
  fetchBufferFromUrl,
  isCloudinaryEnabled,
  uploadRawBuffer,
} from '../../config/cloudinary.js';
import { env } from '../../config/env.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { checkClientLimit } from '../../middlewares/limit.middleware.js';
import { requireModule, requirePermission } from '../../middlewares/permission.middleware.js';
import { requireTenant } from '../../middlewares/tenant.middleware.js';
import { validate, validateUpload } from '../../middlewares/validate.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { AppError } from '../../utils/appError.js';
import { assertExpectedUpdatedAt } from '../../utils/concurrency.js';
import { sendSuccess } from '../../utils/apiResponse.js';

const router = Router();
const uploadPdf = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const mappingItemSchema = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  customFieldId: z.coerce.number().int().positive().nullable().optional(),
  fieldKey: z.string().trim().min(1).max(100),
  displayLabel: z.string().trim().max(150).optional(),
  sourceMode: z.enum(['dynamic_field', 'manual_entry', 'hybrid']).default('dynamic_field'),
  defaultManualValue: z.string().max(2000).optional().nullable(),
  pageNumber: z.coerce.number().int().min(1),
  xRatio: z.coerce.number().min(0).max(1),
  yRatio: z.coerce.number().min(0).max(1),
  widthRatio: z.coerce.number().gt(0).max(1),
  heightRatio: z.coerce.number().gt(0).max(1),
  fontFamily: z.string().max(100).default('NotoSans'),
  fontSize: z.coerce.number().min(6).max(72).default(14),
  fontColor: z.string().max(20).default('#111827'),
  alignment: z.enum(['left', 'center', 'right']).default('left'),
  wordWrap: z.boolean().default(true),
  fitToBox: z.boolean().default(true),
});

const saveMappingsSchema = z.object({
  mappings: z.array(mappingItemSchema),
});

async function saveTemplateBuffer({ tenantId, userId, buffer, originalFilename, name, category, description, starterMappings = [] }) {
  // Verify %PDF header and extract page dimensions via pdf-lib
  if (!buffer || buffer.slice(0, 5).toString('ascii') !== '%PDF-') {
    throw new AppError('Uploaded file is not a valid PDF document.', {
      statusCode: 400,
      code: 'INVALID_PDF_FILE',
    });
  }

  let pdfDoc;
  try {
    const { PDFDocument } = await import('pdf-lib');
    pdfDoc = await PDFDocument.load(buffer);
  } catch {
    throw new AppError('Could not parse PDF structure.', { statusCode: 400, code: 'CORRUPT_PDF_FILE' });
  }

  const pages = pdfDoc.getPages();
  const pageDimensions = pages.map((page, index) => {
    const { width, height } = page.getSize();
    return { pageNumber: index + 1, width: Number(width.toFixed(2)), height: Number(height.toFixed(2)) };
  });

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  let storageProvider = 'local';
  let bucketOrRoot = 'storage';
  let relativePath;

  if (isCloudinaryEnabled()) {
    const uploaded = await uploadRawBuffer({
      buffer,
      folder: `socialhub/clients/${tenantId}/templates`,
      publicId: `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.pdf`,
    });
    storageProvider = 'cloudinary';
    bucketOrRoot = uploaded.publicId;
    relativePath = uploaded.secureUrl;
  } else {
    const relDir = path.join('clients', String(tenantId), 'templates');
    const absDir = path.join(env.storageRoot, relDir);
    await fs.mkdir(absDir, { recursive: true });

    const diskFilename = `${Date.now()}-${crypto.randomUUID()}.pdf`;
    relativePath = path.join(relDir, diskFilename);
    await fs.writeFile(path.join(env.storageRoot, relativePath), buffer);
  }

  const created = await withTransaction(async (tx) => {
    const fileRes = await tx.query(
      `INSERT INTO file_storage (client_id, storage_provider, bucket_or_root, relative_path, original_filename, mime_type, size_bytes, sha256, is_private, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, 'application/pdf', $6, $7, TRUE, $8)
       RETURNING id`,
      [tenantId, storageProvider, bucketOrRoot, relativePath, originalFilename, buffer.length, sha256, userId]
    );
    const fileId = Number(fileRes.rows[0].id);

    const tplRes = await tx.query(
      `INSERT INTO pdf_templates (client_id, name, category, description, page_count, status, is_active, created_by)
       VALUES ($1, $2, $3, $4, $5, 'active', TRUE, $6)
       RETURNING *`,
      [tenantId, name, category || 'General', description || null, pages.length, userId]
    );
    const tpl = tplRes.rows[0];

    const verRes = await tx.query(
      `INSERT INTO pdf_template_versions (client_id, pdf_template_id, version_number, file_storage_id, page_dimensions, is_current, created_by)
       VALUES ($1, $2, 1, $3, $4::jsonb, TRUE, $5)
       RETURNING *`,
      [tenantId, tpl.id, fileId, JSON.stringify(pageDimensions), userId]
    );
    const ver = verRes.rows[0];

    await tx.query(`UPDATE pdf_templates SET current_version_id = $1 WHERE id = $2`, [ver.id, tpl.id]);

    const savedMappings = [];
    for (const m of starterMappings) {
      const mRes = await tx.query(
        `INSERT INTO pdf_field_mappings (
           client_id, pdf_template_id, pdf_template_version_id, custom_field_id,
           field_key, display_label, source_mode, default_manual_value, page_number,
           x_ratio, y_ratio, width_ratio, height_ratio, font_family, font_size,
           font_color, alignment, word_wrap, fit_to_box, is_active
         )
         VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, TRUE, TRUE, TRUE)
         RETURNING *`,
        [
          tenantId,
          tpl.id,
          ver.id,
          m.fieldKey,
          m.displayLabel || m.fieldKey,
          m.sourceMode || 'manual_entry',
          m.defaultManualValue ?? null,
          m.pageNumber || 1,
          m.xRatio,
          m.yRatio,
          m.widthRatio,
          m.heightRatio,
          m.fontFamily || 'TimesRoman',
          m.fontSize || 14,
          m.fontColor || '#111827',
          m.alignment || 'center',
        ]
      );
      savedMappings.push(mRes.rows[0]);
    }

    return {
      ...tpl,
      current_version_id: Number(ver.id),
      page_dimensions: pageDimensions,
      mappings: savedMappings,
    };
  });

  return created;
}

/**
 * @openapi
 * /pdf/templates:
 *   get:
 *     tags: [PDF]
 *     summary: List PDF templates owned by the active tenant
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: List of PDF templates
 */
const mappingParamsSchema = z.object({ id: positiveIdSchema, mappingId: positiveIdSchema });
const uploadPdfBodySchema = z.object({
  name: z.string().trim().max(200).optional(),
  category: z.string().trim().max(100).optional(),
  description: z.string().max(1000).optional(),
}).passthrough();
const updateTemplateSettingsSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  category: z.string().trim().max(100).optional(),
  description: z.string().max(1000).optional(),
  status: z.enum(['active', 'archived']).optional(),
});

router.get(
  '/',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_TEMPLATES),
  requirePermission(PERMISSIONS.PDF_TEMPLATES_VIEW),
  validate({ noInput: true }),
  async (req, res, next) => {
    try {
      const listRes = await query(
        `SELECT pt.id, pt.name, pt.category, pt.description, pt.page_count, pt.current_version_id,
                pt.status, pt.created_at, ptv.page_dimensions,
                COALESCE(
                  (SELECT json_agg(pfm ORDER BY pfm.page_number, pfm.id)
                   FROM pdf_field_mappings pfm
                   WHERE pfm.pdf_template_id = pt.id
                     AND pfm.pdf_template_version_id = pt.current_version_id
                     AND pfm.client_id = $1
                     AND pfm.is_active = TRUE),
                  '[]'::json
                ) AS mappings
         FROM pdf_templates pt
         LEFT JOIN pdf_template_versions ptv ON ptv.id = pt.current_version_id
         WHERE pt.client_id = $1 AND pt.deleted_at IS NULL
         ORDER BY pt.id DESC`,
        [req.tenantId]
      );
      return sendSuccess(res, { message: 'PDF templates retrieved.', data: listRes.rows });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /pdf/templates/upload:
 *   post:
 *     tags: [PDF]
 *     summary: Upload a single or multi-page PDF template privately
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201:
 *         description: Template uploaded
 */
router.post(
  '/upload',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_TEMPLATES),
  requirePermission(PERMISSIONS.PDF_TEMPLATES_ADD),
  checkClientLimit('storage_mb', 1),
  uploadPdf.single('file'),
  validateUpload({ kind: 'pdf', required: false }),
  validate({ body: uploadPdfBodySchema }),
  async (req, res, next) => {
    try {
      if (!req.file) {
        throw new AppError('Please choose a PDF file to upload.', { statusCode: 400, code: 'FILE_REQUIRED' });
      }
      const tplName = String(req.body.name || req.file.originalname.replace(/\.pdf$/i, '')).trim();
      const created = await saveTemplateBuffer({
        tenantId: req.tenantId,
        userId: req.auth.userId,
        buffer: req.file.buffer,
        originalFilename: req.file.originalname,
        name: tplName || 'Untitled PDF Template',
        category: req.body.category || 'General',
        description: req.body.description || '',
      });

      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'PDF_TEMPLATE_UPLOADED',
        entityType: 'pdf_template',
        entityId: Number(created.id),
        metadata: { name: created.name, pageCount: created.page_count },
        req,
      });

      return sendSuccess(res, { statusCode: 201, message: 'PDF template uploaded.', data: created });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /pdf/templates/{id}:
 *   get:
 *     tags: [PDF]
 *     summary: Get a single PDF template and its active field mappings
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: PDF template details }
 *   put:
 *     tags: [PDF]
 *     summary: Update PDF template metadata or archive status
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Template updated }
 *   delete:
 *     tags: [PDF]
 *     summary: Soft-delete a PDF template
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Template deleted }
 * /pdf/templates/{id}/file:
 *   get:
 *     tags: [PDF]
 *     summary: Stream the private PDF template file for authorized preview
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: PDF binary stream }
 */
router.get(
  '/:id',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_TEMPLATES),
  requirePermission(PERMISSIONS.PDF_TEMPLATES_VIEW),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const tplId = Number(req.params.id);
      const tplRes = await query(
        `SELECT pt.*, ptv.page_dimensions
         FROM pdf_templates pt
         LEFT JOIN pdf_template_versions ptv ON ptv.id = pt.current_version_id
         WHERE pt.id = $1 AND pt.client_id = $2 AND pt.deleted_at IS NULL`,
        [tplId, req.tenantId]
      );
      if (tplRes.rowCount === 0) {
        throw new AppError('PDF template not found.', { statusCode: 404, code: 'TEMPLATE_NOT_FOUND' });
      }
      const mappingsRes = await query(
        `SELECT * FROM pdf_field_mappings
         WHERE client_id = $1 AND pdf_template_id = $2 AND pdf_template_version_id = $3 AND is_active = TRUE
         ORDER BY page_number ASC, id ASC`,
        [req.tenantId, tplId, tplRes.rows[0].current_version_id]
      );
      return sendSuccess(res, {
        message: 'PDF template retrieved.',
        data: { ...tplRes.rows[0], mappings: mappingsRes.rows },
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  '/:id/file',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_TEMPLATES),
  requirePermission(PERMISSIONS.PDF_TEMPLATES_VIEW),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const tplId = Number(req.params.id);
      const fileRes = await query(
        `SELECT fs.storage_provider, fs.relative_path, fs.original_filename
         FROM pdf_templates pt
         JOIN pdf_template_versions ptv ON ptv.id = pt.current_version_id
         JOIN file_storage fs ON fs.id = ptv.file_storage_id
         WHERE pt.id = $1 AND pt.client_id = $2 AND pt.deleted_at IS NULL`,
        [tplId, req.tenantId]
      );
      if (fileRes.rowCount === 0) {
        throw new AppError('Template PDF file not found.', { statusCode: 404, code: 'TEMPLATE_NOT_FOUND' });
      }
      const fileRow = fileRes.rows[0];
      let bytes;
      try {
        bytes =
          fileRow.storage_provider === 'cloudinary'
            ? await fetchBufferFromUrl(fileRow.relative_path)
            : await fs.readFile(path.join(env.storageRoot, fileRow.relative_path));
      } catch (err) {
        if (err?.code === 'ENOENT') {
          throw new AppError('Template PDF file is missing from storage.', { statusCode: 404, code: 'FILE_NOT_AVAILABLE' });
        }
        throw err;
      }
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${fileRes.rows[0].original_filename}"`);
      return res.send(bytes);
    } catch (err) {
      return next(err);
    }
  }
);

router.put(
  '/:id',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_TEMPLATES),
  requirePermission(PERMISSIONS.PDF_TEMPLATES_EDIT),
  validate({ params: idParamSchema, body: updateTemplateSettingsSchema }),
  async (req, res, next) => {
    try {
      const body = z
        .object({
          name: z.string().trim().min(1).max(200).optional(),
          category: z.string().trim().max(100).optional(),
          description: z.string().max(1000).optional(),
          status: z.enum(['active', 'archived']).optional(),
        })
        .parse(req.body);
      const up = await query(
        `UPDATE pdf_templates
         SET name = COALESCE($1, name),
             category = COALESCE($2, category),
             description = COALESCE($3, description),
             status = COALESCE($4, status),
             updated_at = NOW()
         WHERE id = $5 AND client_id = $6 AND deleted_at IS NULL
         RETURNING *`,
        [body.name ?? null, body.category ?? null, body.description ?? null, body.status ?? null, Number(req.params.id), req.tenantId]
      );
      if (up.rowCount === 0) throw new AppError('Template not found.', { statusCode: 404, code: 'TEMPLATE_NOT_FOUND' });
      return sendSuccess(res, { message: 'Template settings updated.', data: up.rows[0] });
    } catch (err) {
      return next(err);
    }
  }
);

router.delete(
  '/:id',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_TEMPLATES),
  requirePermission(PERMISSIONS.PDF_TEMPLATES_DELETE),
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const updated = await query(
        `UPDATE pdf_templates SET is_active = FALSE, status = 'deleted', deleted_at = NOW(), updated_at = NOW()
         WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL RETURNING id`,
        [Number(req.params.id), req.tenantId]
      );
      if (updated.rowCount === 0) {
        throw new AppError('Template not found.', { statusCode: 404, code: 'TEMPLATE_NOT_FOUND' });
      }
      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'PDF_TEMPLATE_DELETED',
        entityType: 'pdf_template',
        entityId: Number(updated.rows[0].id),
        req,
      });
      return sendSuccess(res, { message: 'PDF template deleted.' });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /pdf/templates/{id}/mappings:
 *   post:
 *     tags: [PDF]
 *     summary: Save normalized coordinate placements for a PDF template
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Mappings saved
 */
router.post(
  '/:id/mappings',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_TEMPLATES),
  requirePermission(PERMISSIONS.PDF_TEMPLATES_EDIT),
  validate({ params: idParamSchema, body: saveMappingsSchema }),
  async (req, res, next) => {
    try {
      const tplId = Number(req.params.id);
      const { mappings } = saveMappingsSchema.parse(req.body);

      const tplRes = await query(
        `SELECT id, current_version_id, updated_at FROM pdf_templates
         WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL`,
        [tplId, req.tenantId]
      );
      if (tplRes.rowCount === 0) {
        throw new AppError('Template not found.', { statusCode: 404, code: 'TEMPLATE_NOT_FOUND' });
      }
      assertExpectedUpdatedAt(tplRes.rows[0].updated_at, req.body?.expectedUpdatedAt);
      const versionId = Number(tplRes.rows[0].current_version_id);

      const saved = await withTransaction(async (tx) => {
        await tx.query(
          `UPDATE pdf_field_mappings SET is_active = FALSE, updated_at = NOW()
           WHERE client_id = $1 AND pdf_template_id = $2 AND pdf_template_version_id = $3`,
          [req.tenantId, tplId, versionId]
        );
        await tx.query(
          `UPDATE pdf_templates SET updated_at = NOW() WHERE id = $1 AND client_id = $2`,
          [tplId, req.tenantId]
        );

        const insertedRows = [];
        for (const m of mappings) {
          const ins = await tx.query(
            `INSERT INTO pdf_field_mappings (
               client_id, pdf_template_id, pdf_template_version_id, custom_field_id,
               field_key, display_label, source_mode, default_manual_value, page_number,
               x_ratio, y_ratio, width_ratio, height_ratio, font_family, font_size,
               font_color, alignment, word_wrap, fit_to_box, is_active
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, TRUE)
             RETURNING *`,
            [
              req.tenantId,
              tplId,
              versionId,
              m.customFieldId || null,
              m.fieldKey,
              m.displayLabel || m.fieldKey,
              m.sourceMode,
              m.defaultManualValue ?? null,
              m.pageNumber,
              m.xRatio,
              m.yRatio,
              m.widthRatio,
              m.heightRatio,
              m.fontFamily,
              m.fontSize,
              m.fontColor,
              m.alignment,
              m.wordWrap,
              m.fitToBox,
            ]
          );
          insertedRows.push(ins.rows[0]);
        }
        return insertedRows;
      });

      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'PDF_MAPPINGS_SAVED',
        entityType: 'pdf_template',
        entityId: tplId,
        metadata: { count: saved.length },
        req,
      });

      return sendSuccess(res, { message: 'Template mappings saved.', data: saved });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /pdf/templates/{id}/mappings/{mappingId}:
 *   put:
 *     tags: [PDF]
 *     summary: Update an individual field placement box on a PDF template
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *       - in: path
 *         name: mappingId
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Mapping updated
 */
router.put(
  '/:id/mappings/:mappingId',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.PDF_TEMPLATES),
  requirePermission(PERMISSIONS.PDF_TEMPLATES_EDIT),
  validate({ params: mappingParamsSchema, body: mappingItemSchema.partial() }),
  async (req, res, next) => {
    try {
      const tplId = Number(req.params.id);
      const mappingId = Number(req.params.mappingId);
      const patch = mappingItemSchema.partial().parse(req.body);

      const up = await query(
        `UPDATE pdf_field_mappings
         SET custom_field_id = COALESCE($1, custom_field_id),
             field_key = COALESCE($2, field_key),
             display_label = COALESCE($3, display_label),
             source_mode = COALESCE($4, source_mode),
             default_manual_value = COALESCE($5, default_manual_value),
             page_number = COALESCE($6, page_number),
             x_ratio = COALESCE($7, x_ratio),
             y_ratio = COALESCE($8, y_ratio),
             width_ratio = COALESCE($9, width_ratio),
             height_ratio = COALESCE($10, height_ratio),
             font_family = COALESCE($11, font_family),
             font_size = COALESCE($12, font_size),
             font_color = COALESCE($13, font_color),
             alignment = COALESCE($14, alignment),
             word_wrap = COALESCE($15, word_wrap),
             fit_to_box = COALESCE($16, fit_to_box),
             updated_at = NOW()
         WHERE id = $17 AND pdf_template_id = $18 AND client_id = $19 AND is_active = TRUE
         RETURNING *`,
        [
          patch.customFieldId !== undefined ? patch.customFieldId : null,
          patch.fieldKey ?? null,
          patch.displayLabel ?? null,
          patch.sourceMode ?? null,
          patch.defaultManualValue !== undefined ? patch.defaultManualValue : null,
          patch.pageNumber ?? null,
          patch.xRatio ?? null,
          patch.yRatio ?? null,
          patch.widthRatio ?? null,
          patch.heightRatio ?? null,
          patch.fontFamily ?? null,
          patch.fontSize ?? null,
          patch.fontColor ?? null,
          patch.alignment ?? null,
          patch.wordWrap ?? null,
          patch.fitToBox ?? null,
          mappingId,
          tplId,
          req.tenantId,
        ]
      );

      if (up.rowCount === 0) {
        throw new AppError('Template mapping not found.', { statusCode: 404, code: 'MAPPING_NOT_FOUND' });
      }

      return sendSuccess(res, { message: 'Template mapping updated.', data: up.rows[0] });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
