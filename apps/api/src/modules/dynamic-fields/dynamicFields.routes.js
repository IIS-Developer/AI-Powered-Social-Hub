import { Router } from 'express';
import { z } from 'zod';
import { idParamSchema, MODULE_KEYS, PERMISSIONS } from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { requireAnyPermission, requireModule, requirePermission } from '../../middlewares/permission.middleware.js';
import { requireTenant } from '../../middlewares/tenant.middleware.js';
import { listQuerySchema, validate } from '../../middlewares/validate.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { AppError } from '../../utils/appError.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { parseListQuery, buildSearchClause, buildOrderBy, paginatedData, wantsPagination } from '../../utils/pagination.js';

const router = Router();

const createFieldSchema = z.object({
  fieldKey: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z][a-z0-9_]*$/, 'Field key must start with a lowercase letter and use only a-z, 0-9, _'),
  label: z.string().trim().min(1).max(150),
  fieldType: z.enum([
    'text',
    'number',
    'mobile',
    'email',
    'date',
    'dropdown',
    'textarea',
    'checkbox',
    'radio',
    'file_upload',
    'image_upload',
    'qr_code',
  ]),
  isRequired: z.boolean().default(false),
  placeholder: z.string().max(255).optional(),
  defaultValue: z.string().max(500).optional(),
  allowExcelImport: z.boolean().default(true),
  allowPdfMapping: z.boolean().default(true),
  displayOrder: z.number().int().min(0).default(0),
  options: z.array(z.string().trim().min(1)).optional(),
});

const updateFieldSchema = z.object({
  label: z.string().trim().min(1).max(150).optional(),
  isRequired: z.boolean().optional(),
  placeholder: z.string().max(255).nullable().optional(),
  defaultValue: z.string().max(500).nullable().optional(),
  isActive: z.boolean().optional(),
  allowExcelImport: z.boolean().optional(),
  allowPdfMapping: z.boolean().optional(),
  displayOrder: z.number().int().min(0).optional(),
  options: z.array(z.string().trim().min(1)).optional(),
});

/**
 * @openapi
 * /config/fields:
 *   get:
 *     tags: [Dynamic Fields]
 *     summary: List configured dynamic fields for the active tenant
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Dynamic fields list
 */
const fieldsListQuerySchema = listQuerySchema(['id', 'field_key', 'label', 'field_type', 'display_order'], 'display_order');
const excelTemplateKeyParamsSchema = z.object({ key: z.string().trim().min(1).max(64) });

router.get(
  '/fields',
  authenticate,
  requireTenant,
  requireAnyPermission(
    PERMISSIONS.DYNAMIC_FIELDS_VIEW,
    PERMISSIONS.PDF_TEMPLATES_VIEW,
    PERMISSIONS.PDF_GENERATION_VIEW,
    PERMISSIONS.CAMPAIGNS_VIEW
  ),
  validate({ query: fieldsListQuerySchema }),
  async (req, res, next) => {
    try {
      const lp = parseListQuery(req, {
        sortMap: { id: 'cf.id', label: 'cf.label', field_type: 'cf.field_type', display_order: 'cf.display_order', created_at: 'cf.created_at' },
        defaultSort: 'display_order',
        defaultLimit: 50,
      });
      const params = [req.tenantId];
      let where = 'cf.client_id = $1';
      const qClause = buildSearchClause(lp.q, ['cf.label', 'cf.field_key'], params);
      if (qClause) where += qClause;
      const paginated = wantsPagination(req) || !!lp.q;

      const selectCols = `cf.*,
                COALESCE(
                  (SELECT json_agg(json_build_object('id', cfo.id, 'label', cfo.option_label, 'value', cfo.option_value) ORDER BY cfo.display_order)
                   FROM custom_field_options cfo WHERE cfo.custom_field_id = cf.id AND cfo.is_active = TRUE),
                  '[]'::json
                ) AS options`;
      const fromJoin = 'FROM custom_fields cf';

      if (paginated) {
        const countRes = await query(`SELECT COUNT(*)::int AS total ${fromJoin} WHERE ${where}`, params);
        const rowsRes = await query(
          `SELECT ${selectCols} ${fromJoin} WHERE ${where}${buildOrderBy(lp.sortExpr, lp.sortOrder, 'cf.display_order ASC, cf.id ASC')} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, lp.limit, lp.offset]
        );
        return sendSuccess(res, {
          message: 'Dynamic fields retrieved.',
          data: paginatedData(rowsRes.rows, countRes.rows[0]?.total, lp),
        });
      }

      const fieldsRes = await query(
        `SELECT ${selectCols} ${fromJoin} WHERE ${where} ORDER BY cf.display_order ASC, cf.id ASC`,
        params
      );
      return sendSuccess(res, { message: 'Dynamic fields retrieved.', data: fieldsRes.rows });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /config/fields:
 *   post:
 *     tags: [Dynamic Fields]
 *     summary: Create a dynamic field for the active tenant
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201:
 *         description: Dynamic field created
 */
router.post(
  '/fields',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.DYNAMIC_FIELDS),
  requirePermission(PERMISSIONS.DYNAMIC_FIELDS_ADD),
  validate({ body: createFieldSchema }),
  async (req, res, next) => {
    try {
      const payload = createFieldSchema.parse(req.body);
      const [dupKey, dupLabel] = await Promise.all([
        query(`SELECT id FROM custom_fields WHERE client_id = $1 AND LOWER(field_key) = LOWER($2) LIMIT 1`, [
          req.tenantId,
          payload.fieldKey.trim(),
        ]),
        query(`SELECT id FROM custom_fields WHERE client_id = $1 AND LOWER(label) = LOWER($2) AND is_active = TRUE LIMIT 1`, [
          req.tenantId,
          payload.label.trim(),
        ]),
      ]);
      if (dupKey.rowCount > 0) {
        throw new AppError('A custom field with this key already exists.', {
          statusCode: 409,
          code: 'ALREADY_REGISTERED',
          field: 'fieldKey',
        });
      }
      if (dupLabel.rowCount > 0) {
        throw new AppError('A custom field with this label already exists.', {
          statusCode: 409,
          code: 'ALREADY_REGISTERED',
          field: 'label',
        });
      }
      const created = await withTransaction(async (tx) => {
        const ins = await tx.query(
          `INSERT INTO custom_fields (
             client_id, field_key, label, field_type, is_required, placeholder,
             default_value, allow_excel_import, allow_pdf_mapping, display_order, created_by
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           RETURNING *`,
          [
            req.tenantId,
            payload.fieldKey,
            payload.label,
            payload.fieldType,
            payload.isRequired,
            payload.placeholder || null,
            payload.defaultValue || null,
            payload.allowExcelImport,
            payload.allowPdfMapping,
            payload.displayOrder,
            req.auth.userId,
          ]
        );
        const field = ins.rows[0];

        if (Array.isArray(payload.options) && payload.options.length > 0) {
          for (let i = 0; i < payload.options.length; i += 1) {
            await tx.query(
              `INSERT INTO custom_field_options (client_id, custom_field_id, option_label, option_value, display_order)
               VALUES ($1, $2, $3, $4, $5)`,
              [req.tenantId, field.id, payload.options[i], payload.options[i], i + 1]
            );
          }
        }
        await tx.query(
          `INSERT INTO custom_field_versions (client_id, custom_field_id, version_number, snapshot, changed_by)
           VALUES ($1, $2, 1, $3::jsonb, $4)`,
          [req.tenantId, field.id, JSON.stringify(field), req.auth.userId]
        );
        return field;
      });

      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'DYNAMIC_FIELD_CREATED',
        entityType: 'custom_field',
        entityId: Number(created.id),
        metadata: { fieldKey: created.field_key },
        req,
      });

      return sendSuccess(res, { statusCode: 201, message: 'Dynamic field created.', data: created });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /config/fields/{id}:
 *   put:
 *     tags: [Dynamic Fields]
 *     summary: Update a dynamic field for the active tenant (fieldKey stays locked)
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Dynamic field updated }
 */
router.put(
  '/fields/:id',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.DYNAMIC_FIELDS),
  requirePermission(PERMISSIONS.DYNAMIC_FIELDS_EDIT),
  validate({ params: idParamSchema, body: updateFieldSchema }),
  async (req, res, next) => {
    try {
      const fieldId = Number(req.params.id);
      const payload = updateFieldSchema.parse(req.body);
      if (payload.label) {
        const dupLabel = await query(
          `SELECT id FROM custom_fields WHERE client_id = $1 AND LOWER(label) = LOWER($2) AND id <> $3 AND is_active = TRUE LIMIT 1`,
          [req.tenantId, payload.label.trim(), fieldId]
        );
        if (dupLabel.rowCount > 0) {
          throw new AppError('A custom field with this label already exists.', {
            statusCode: 409,
            code: 'ALREADY_REGISTERED',
            field: 'label',
          });
        }
      }
      const updated = await withTransaction(async (tx) => {
        const up = await tx.query(
          `UPDATE custom_fields
           SET label = COALESCE($1, label),
               is_required = COALESCE($2, is_required),
               placeholder = CASE WHEN $3 = '' THEN NULL ELSE COALESCE($3, placeholder) END,
               default_value = CASE WHEN $4 = '' THEN NULL ELSE COALESCE($4, default_value) END,
               is_active = COALESCE($5, is_active),
               allow_excel_import = COALESCE($6, allow_excel_import),
               allow_pdf_mapping = COALESCE($7, allow_pdf_mapping),
               display_order = COALESCE($8, display_order),
               updated_at = NOW()
           WHERE id = $9 AND client_id = $10
           RETURNING *`,
          [
            payload.label ?? null,
            payload.isRequired ?? null,
            payload.placeholder ?? null,
            payload.defaultValue ?? null,
            payload.isActive ?? null,
            payload.allowExcelImport ?? null,
            payload.allowPdfMapping ?? null,
            payload.displayOrder ?? null,
            fieldId,
            req.tenantId,
          ]
        );
        if (up.rowCount === 0) {
          throw new AppError('Dynamic field not found for this client.', { statusCode: 404, code: 'FIELD_NOT_FOUND' });
        }
        const field = up.rows[0];
        if (Array.isArray(payload.options)) {
          await tx.query(`UPDATE custom_field_options SET is_active = FALSE WHERE custom_field_id = $1`, [fieldId]);
          for (let i = 0; i < payload.options.length; i += 1) {
            await tx.query(
              `INSERT INTO custom_field_options (client_id, custom_field_id, option_label, option_value, display_order, is_active)
               VALUES ($1, $2, $3, $4, $5, TRUE)`,
              [req.tenantId, field.id, payload.options[i], payload.options[i], i + 1]
            );
          }
        }
        const verRes = await tx.query(
          `SELECT COALESCE(MAX(version_number), 0)::int + 1 AS next_ver FROM custom_field_versions WHERE custom_field_id = $1`,
          [fieldId]
        );
        await tx.query(
          `INSERT INTO custom_field_versions (client_id, custom_field_id, version_number, snapshot, changed_by)
           VALUES ($1, $2, $3, $4::jsonb, $5)`,
          [req.tenantId, field.id, verRes.rows[0].next_ver, JSON.stringify(field), req.auth.userId]
        );
        return field;
      });
      return sendSuccess(res, { message: 'Dynamic field updated.', data: updated });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /config/excel-template/{key}:
 *   get:
 *     tags: [Dynamic Fields]
 *     summary: Download a dynamically generated Excel (.xlsx) import template for the client
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: key
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Excel .xlsx file download
 */
router.get(
  '/excel-template/:key',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CONTACTS),
  requirePermission(PERMISSIONS.CONTACTS_VIEW),
  validate({ params: excelTemplateKeyParamsSchema }),
  async (req, res, next) => {
    try {
      const fieldsRes = await query(
        `SELECT field_key, label, field_type, is_required, placeholder
         FROM custom_fields
         WHERE client_id = $1 AND is_active = TRUE AND allow_excel_import = TRUE
         ORDER BY display_order ASC, id ASC`,
        [req.tenantId]
      );

      const { default: ExcelJS } = await import('exceljs');
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Contacts');

      const columns = [
        { header: 'full_name', key: 'full_name', width: 24 },
        { header: 'mobile_number', key: 'mobile_number', width: 18 },
        { header: 'email', key: 'email', width: 26 },
        ...fieldsRes.rows.map((f) => ({
          header: f.field_key,
          key: f.field_key,
          width: 22,
        })),
      ];
      sheet.columns = columns;
      sheet.getRow(1).font = { bold: true };

      // Add 2 fake example rows (Assignment Section 14) so user can test upload immediately
      const sample1 = { full_name: 'Rajesh Patel (Sample)', mobile_number: '9876543210', email: 'rajesh.sample@example.local' };
      const sample2 = { full_name: 'Neha Desai (Sample)', mobile_number: '9876543211', email: 'neha.sample@example.local' };
      fieldsRes.rows.forEach((f, idx) => {
        sample1[f.field_key] = f.field_type === 'number' ? String(idx + 1) : `${f.label} Sample 1`;
        sample2[f.field_key] = f.field_type === 'number' ? String(idx + 2) : `${f.label} Sample 2`;
      });
      sheet.addRow(sample1);
      sheet.addRow(sample2);

      const buffer = await workbook.xlsx.writeBuffer();
      const safeKey = String(req.params.key || 'contacts').replace(/[^a-zA-Z0-9_-]/g, '');
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${safeKey}-sample-template.xlsx"`);
      return res.send(Buffer.from(buffer));
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
