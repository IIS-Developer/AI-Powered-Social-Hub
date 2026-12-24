import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { MODULE_KEYS, PERMISSIONS } from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { requireModule, requirePermission } from '../../middlewares/permission.middleware.js';
import { requireTenant } from '../../middlewares/tenant.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { AppError } from '../../utils/appError.js';
import { assertExpectedUpdatedAt } from '../../utils/concurrency.js';
import { idempotency } from '../../middlewares/idempotency.middleware.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { detectMobileColumn, detectSpreadsheetHeaderRow, extractCellText, loadSpreadsheetWorksheet } from '../../utils/spreadsheet.js';
import { digitsOnly } from '../../utils/phone.js';
import { parseListQuery, buildOrderBy, paginatedData, wantsPagination } from '../../utils/pagination.js';
import { normalizeWhatsappDigits } from '../whatsapp/whatsappProvider.adapter.js';

const router = Router();
const uploadExcel = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

export function isLikelyDummyPhone(digits) {
  const clean = digitsOnly(digits);
  const local = clean.length > 10 ? clean.slice(-10) : clean;
  if (local.length < 10) return true;
  if (/^(\d)\1{9}$/.test(local)) return true;
  if (/^(\d{2})\1{4}$/.test(local)) return true;
  return false;
}

export function parseImportFlags(rawObj = {}) {
  const optOutRaw =
    rawObj.is_opted_out ?? rawObj.opted_out ?? rawObj.opt_out ?? rawObj.unsubscribed ?? '';
  const optOutNorm = String(optOutRaw).trim().toLowerCase();
  const isOptedOut = ['true', '1', 'yes', 'y', 'opted_out', 'opt_out', 'opt out'].includes(optOutNorm);

  const consentRaw = rawObj.consent_given ?? rawObj.consent ?? rawObj.opted_in ?? '';
  const consentNorm = String(consentRaw).trim().toLowerCase();
  const consentGiven = ['false', '0', 'no', 'n', 'none', 'no_consent'].includes(consentNorm) ? false : true;

  return { isOptedOut, consentGiven };
}

const contactSchema = z.object({
  fullName: z.string().trim().min(1).max(200),
  mobileNumber: z
    .string()
    .trim()
    .transform((v) => normalizeWhatsappDigits(v, '91'))
    .pipe(z.string().regex(/^[0-9]{10,15}$/, 'Mobile number must be 10-15 digits (include country code if outside default region)')),
  email: z.string().trim().email().optional().or(z.literal('')),
  customData: z.record(z.any()).default({}),
  consentGiven: z.boolean().default(true),
});


async function parseAndValidateExcel(buffer, clientId, filename = '', { headerRowOverride = null } = {}) {
  const [sheet, fieldsRes, existingRes] = await Promise.all([
    loadSpreadsheetWorksheet(buffer, filename),
    query(
      `SELECT field_key, label, is_required, allow_excel_import
       FROM custom_fields WHERE client_id = $1 AND is_active = TRUE`,
      [clientId]
    ),
    query(
      `SELECT mobile_number FROM contacts WHERE client_id = $1 AND deleted_at IS NULL`,
      [clientId]
    ),
  ]);

  const knownFields = fieldsRes.rows.flatMap((f) => [f.field_key, f.label]).filter(Boolean);
  const detected = detectSpreadsheetHeaderRow(sheet, { knownFields, headerRowOverride });
  if (!detected || sheet.rowCount <= detected.headerRowNumber) {
    throw new AppError('Excel file is empty or missing data rows.', {
      statusCode: 400,
      code: 'EMPTY_EXCEL_FILE',
    });
  }

  const { headerRowNumber, detectedAutomatically, skippedRows, columns, colIndexes } = detected;
  const headers = [];
  colIndexes.forEach(({ colNumber, raw, norm }) => {
    headers[colNumber] = { raw, norm };
  });

  const existingMobiles = new Set(
    existingRes.rows.map((r) => normalizeWhatsappDigits(r.mobile_number, '91')).filter(Boolean)
  );
  const seenInFile = new Set();
  const dynamicFields = fieldsRes.rows.filter((f) => f.allow_excel_import);

  const previewRows = [];
  const invalidErrors = [];

  const rawRowsForMobile = [];
  for (let rowIdx = headerRowNumber + 1; rowIdx <= sheet.rowCount; rowIdx += 1) {
    const row = sheet.getRow(rowIdx);
    const rawObj = {};
    const headerObj = {};
    let hasAnyValue = false;

    headers.forEach((hdr, colIdx) => {
      if (!hdr) return;
      const cellVal = extractCellText(row.getCell(colIdx));
      if (cellVal) hasAnyValue = true;
      rawObj[hdr.norm] = cellVal;
      rawObj[hdr.raw] = cellVal;
      headerObj[hdr.raw] = cellVal;
    });

    if (!hasAnyValue) continue;
    rawRowsForMobile.push({ rowIdx, rawObj, headerObj });
  }

  const detectedMobileCol = detectMobileColumn(
    colIndexes,
    rawRowsForMobile.map((r) => r.headerObj)
  );

  for (const { rowIdx, rawObj } of rawRowsForMobile) {
    const rawMobile =
      rawObj.mobile_number ||
      rawObj.mobile ||
      rawObj.phone ||
      (detectedMobileCol ? rawObj[detectedMobileCol] : '') ||
      '';
    const mobile = normalizeWhatsappDigits(rawMobile, '91');
    const combinedParts = [rawObj.first_name, rawObj.middle_name, rawObj.last_name]
      .map((s) => String(s || '').trim())
      .filter(Boolean)
      .join(' ');
    const fullName = rawObj.full_name || rawObj.name || rawObj.guest_name || rawObj.voter_name || combinedParts || '';
    const email = rawObj.email || '';
    const { isOptedOut, consentGiven } = parseImportFlags(rawObj);

    const customData = {};
    dynamicFields.forEach((f) => {
      const byKey = rawObj[f.field_key];
      const byLabel = rawObj[normalizeHeader(f.label)];
      const val = byKey !== undefined ? byKey : byLabel;
      if (val !== undefined && val !== '') {
        customData[f.field_key] = val;
      }
    });

    // Preserve any extra normalized columns in customData so uploaded sheets auto-fill templates cleanly
    const reservedKeys = new Set([
      'mobile_number',
      'mobile',
      'phone',
      'email',
      'is_opted_out',
      'opted_out',
      'opt_out',
      'unsubscribed',
      'consent_given',
      'consent',
      'opted_in',
      'full_name',
      'name',
    ]);
    Object.entries(rawObj).forEach(([k, v]) => {
      if (v && !reservedKeys.has(normalizeHeader(k))) {
        if (!customData[k]) customData[k] = v;
      }
    });
    if (fullName && !customData.full_name) {
      customData.full_name = fullName;
    }

    const reasons = [];
    if (!fullName) reasons.push('Missing full name');
    if (!/^[0-9]{10,15}$/.test(mobile)) {
      reasons.push('Mobile must be 10-15 digits');
    } else if (isLikelyDummyPhone(mobile)) {
      reasons.push('Invalid phone: repeating digits (e.g. 9999999999 or 8787878787) are rejected');
    }
    if (mobile && seenInFile.has(mobile)) reasons.push('Duplicate mobile in Excel sheet');
    if (mobile && existingMobiles.has(mobile)) reasons.push('Mobile already exists for this client');

    dynamicFields.forEach((f) => {
      if (f.is_required && !customData[f.field_key]) {
        reasons.push(`Missing required field: ${f.label}`);
      }
    });

    if (mobile) seenInFile.add(mobile);

    const dataRowNumber = rowIdx;
    const valid = reasons.length === 0;
    const item = {
      rowNumber: dataRowNumber,
      fullName,
      mobileNumber: mobile,
      email,
      customData,
      consentGiven,
      isOptedOut,
      valid,
      reasons,
    };
    previewRows.push(item);
    if (!valid) {
      invalidErrors.push({ rowNumber: dataRowNumber, rawRow: rawObj, errorMessages: reasons });
    }
  }

  return {
    headerRow: headerRowNumber,
    detectedAutomatically,
    skippedRows,
    headers: columns,
    mobileColumn: detectedMobileCol,
    rowCount: previewRows.length,
    sampleRows: previewRows.slice(0, 5),
    totalRows: previewRows.length,
    validRows: previewRows.filter((r) => r.valid).length,
    invalidRows: invalidErrors.length,
    previewRows,
    errors: invalidErrors,
  };
}

/**
 * @openapi
 * /contacts:
 *   get:
 *     tags: [Contacts]
 *     summary: List tenant-isolated contacts
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Contacts list
 */
router.get(
  '/',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CONTACTS),
  requirePermission(PERMISSIONS.CONTACTS_VIEW),
  async (req, res, next) => {
    try {
      const search = String(req.query.search || req.query.q || '').trim();
      const groupId = Number(req.query.groupId || 0);
      const params = [req.tenantId];
      let whereSql = `c.client_id = $1 AND c.deleted_at IS NULL`;
      let joinSql = '';

      if (groupId > 0) {
        params.push(groupId);
        joinSql = `JOIN contact_group_members cgm ON cgm.contact_id = c.id AND cgm.client_id = c.client_id`;
        whereSql += ` AND cgm.group_id = $${params.length}`;
      }
      if (search) {
        params.push(`%${search}%`);
        whereSql += ` AND (c.full_name ILIKE $${params.length} OR c.mobile_number ILIKE $${params.length})`;
      }

      // Server-side pagination/sort (opt-in via page|limit|paginated=1 or q)
      const lp = parseListQuery(req, {
        sortMap: {
          id: 'c.id',
          full_name: 'c.full_name',
          mobile_number: 'c.mobile_number',
          created_at: 'c.created_at',
        },
        defaultSort: 'id',
        defaultLimit: 50,
      });
      const paginated = wantsPagination(req) || !!lp.q;

      if (paginated) {
        const countRes = await query(
          `SELECT COUNT(DISTINCT c.id)::int AS total FROM contacts c ${joinSql} WHERE ${whereSql}`,
          params
        );
        const orderBy = buildOrderBy(lp.sortExpr, lp.sortOrder, 'c.id DESC');
        const rowsRes = await query(
          `SELECT c.id, c.mobile_number, c.full_name, c.email, c.custom_data, c.consent_given, c.is_opted_out, c.created_at
           FROM contacts c
           ${joinSql}
           WHERE ${whereSql}${orderBy} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, lp.limit, lp.offset]
        );
        return sendSuccess(res, {
          message: 'Contacts retrieved.',
          data: paginatedData(rowsRes.rows, countRes.rows[0]?.total, lp),
        });
      }

      const contactsRes = await query(
        `SELECT c.id, c.mobile_number, c.full_name, c.email, c.custom_data, c.consent_given, c.is_opted_out, c.created_at
         FROM contacts c
         ${joinSql}
         WHERE ${whereSql}
         ORDER BY c.id DESC LIMIT 5000`,
        params
      );

      return sendSuccess(res, { message: 'Contacts retrieved.', data: contactsRes.rows });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /contacts/export:
 *   get:
 *     tags: [Contacts]
 *     summary: Export tenant contacts and custom fields as Excel (.xlsx)
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Excel file download }
 * /contacts/bulk:
 *   post:
 *     tags: [Contacts]
 *     summary: Bulk create contacts for the active tenant
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Contacts added }
 * /contacts:
 *   post:
 *     tags: [Contacts]
 *     summary: Add a single contact
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Contact created }
 * /contacts/{id}:
 *   put:
 *     tags: [Contacts]
 *     summary: Update contact details and record custom_data history
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Contact updated }
 *   delete:
 *     tags: [Contacts]
 *     summary: Soft-deactivate a contact
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Contact deactivated }
 * /contacts/{id}/opt-out:
 *   patch:
 *     tags: [Contacts]
 *     summary: Toggle DPDP opt-out flag and log opt_out_records
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Opt-out updated }
 */
router.get(
  '/export',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CONTACTS),
  requirePermission(PERMISSIONS.CONTACTS_EXPORT),
  async (req, res, next) => {
    try {
      const [fieldsRes, contactsRes] = await Promise.all([
        query(
          `SELECT field_key FROM custom_fields WHERE client_id = $1 AND is_active = TRUE ORDER BY display_order ASC, id ASC`,
          [req.tenantId]
        ),
        query(
          `SELECT id, full_name, mobile_number, email, custom_data, consent_given, is_opted_out
           FROM contacts WHERE client_id = $1 AND deleted_at IS NULL ORDER BY id ASC`,
          [req.tenantId]
        ),
      ]);

      const { default: ExcelJS } = await import('exceljs');
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Contacts');
      const keys = fieldsRes.rows.map((f) => f.field_key);
      sheet.columns = [
        { header: 'id', key: 'id', width: 10 },
        { header: 'full_name', key: 'full_name', width: 24 },
        { header: 'mobile_number', key: 'mobile_number', width: 18 },
        { header: 'email', key: 'email', width: 26 },
        { header: 'is_opted_out', key: 'is_opted_out', width: 14 },
        ...keys.map((k) => ({ header: k, key: k, width: 22 })),
      ];
      sheet.getRow(1).font = { bold: true };

      const safeCell = (val) => {
        const s = String(val ?? '');
        return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      };

      contactsRes.rows.forEach((c) => {
        const row = {
          id: c.id,
          full_name: safeCell(c.full_name),
          mobile_number: safeCell(c.mobile_number),
          email: safeCell(c.email || ''),
          is_opted_out: c.is_opted_out ? 'YES' : 'NO',
        };
        const cd = c.custom_data || {};
        keys.forEach((k) => {
          row[k] = safeCell(cd[k] ?? '');
        });
        sheet.addRow(row);
      });

      const buffer = await workbook.xlsx.writeBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="contacts-export.xlsx"');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      return res.send(Buffer.from(buffer));
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/bulk',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CONTACTS),
  requirePermission(PERMISSIONS.CONTACTS_ADD),
  async (req, res, next) => {
    try {
      const items = z.array(contactSchema).min(1).max(5000).parse(req.body?.contacts || []);
      let added = 0;
      const skipped = [];

      await withTransaction(async (tx) => {
        for (const item of items) {
          const dup = await tx.query(
            `SELECT id, deleted_at FROM contacts WHERE client_id = $1 AND mobile_number = $2`,
            [req.tenantId, item.mobileNumber]
          );
          if (dup.rowCount > 0 && dup.rows[0].deleted_at === null) {
            skipped.push({ mobileNumber: item.mobileNumber, reason: 'Duplicate mobile' });
            continue;
          }
          if (dup.rowCount > 0) {
            await tx.query(
              `UPDATE contacts
               SET full_name = $1, email = $2, custom_data = $3::jsonb, consent_given = $4,
                   consent_at = CASE WHEN $4 THEN NOW() ELSE consent_at END,
                   is_active = TRUE, deleted_at = NULL, is_opted_out = FALSE, updated_at = NOW()
               WHERE id = $5`,
              [item.fullName, item.email || null, JSON.stringify(item.customData), item.consentGiven, dup.rows[0].id]
            );
          } else {
            await tx.query(
              `INSERT INTO contacts (client_id, mobile_number, full_name, email, custom_data, consent_given, consent_at, created_by)
               VALUES ($1, $2, $3, $4, $5::jsonb, $6, CASE WHEN $6 THEN NOW() ELSE NULL END, $7)`,
              [req.tenantId, item.mobileNumber, item.fullName, item.email || null, JSON.stringify(item.customData), item.consentGiven, req.auth.userId]
            );
          }
          added += 1;
        }
      });

      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'CONTACTS_BULK_ADDED',
        entityType: 'contact',
        metadata: { added, skippedCount: skipped.length },
        req,
      });
      return sendSuccess(res, { statusCode: 201, message: `Added ${added} contacts.`, data: { added, skipped } });
    } catch (err) {
      return next(err);
    }
  }
);

router.put(
  '/:id',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CONTACTS),
  requirePermission(PERMISSIONS.CONTACTS_EDIT),
  async (req, res, next) => {
    try {
      const contactId = Number(req.params.id);
      const payload = contactSchema.partial().parse(req.body);
      const updated = await withTransaction(async (tx) => {
        const curRes = await tx.query(
          `SELECT * FROM contacts WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL`,
          [contactId, req.tenantId]
        );
        if (curRes.rowCount === 0) throw new AppError('Contact not found.', { statusCode: 404, code: 'CONTACT_NOT_FOUND' });
        const cur = curRes.rows[0];
        assertExpectedUpdatedAt(cur.updated_at, req.body?.expectedUpdatedAt);
        if (payload.mobileNumber) {
          const dupMobile = await tx.query(
            `SELECT id FROM contacts WHERE client_id = $1 AND mobile_number = $2 AND id <> $3 AND deleted_at IS NULL LIMIT 1`,
            [req.tenantId, payload.mobileNumber, contactId]
          );
          if (dupMobile.rowCount > 0) {
            throw new AppError('This mobile number is already registered in contacts.', {
              statusCode: 409,
              code: 'ALREADY_REGISTERED',
              field: 'mobileNumber',
            });
          }
        }
        const nextCustom = payload.customData ? { ...(cur.custom_data || {}), ...payload.customData } : cur.custom_data;

        const up = await tx.query(
          `UPDATE contacts
           SET full_name = COALESCE($1, full_name),
               mobile_number = COALESCE($2, mobile_number),
               email = CASE WHEN $3 = '' THEN NULL ELSE COALESCE($3, email) END,
               custom_data = $4::jsonb,
               updated_at = NOW()
           WHERE id = $5 AND client_id = $6
           RETURNING id, mobile_number, full_name, email, custom_data, consent_given, is_opted_out, updated_at`,
          [payload.fullName ?? null, payload.mobileNumber ?? null, payload.email ?? null, JSON.stringify(nextCustom), contactId, req.tenantId]
        );
        if (payload.customData) {
          await tx.query(
            `INSERT INTO contact_custom_history (client_id, contact_id, previous_data, new_data, changed_by)
             VALUES ($1, $2, $3::jsonb, $4::jsonb, $5)`,
            [req.tenantId, contactId, JSON.stringify(cur.custom_data || {}), JSON.stringify(nextCustom), req.auth.userId]
          );
        }
        return up.rows[0];
      });
      return sendSuccess(res, { message: 'Contact updated.', data: updated });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CONTACTS),
  requirePermission(PERMISSIONS.CONTACTS_ADD),
  async (req, res, next) => {
    try {
      const payload = contactSchema.parse(req.body);
      const inserted = await query(
        `INSERT INTO contacts (client_id, mobile_number, full_name, email, custom_data, consent_given, consent_at, created_by)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, CASE WHEN $6 THEN NOW() ELSE NULL END, $7)
         ON CONFLICT (client_id, mobile_number) DO UPDATE SET
           full_name = EXCLUDED.full_name,
           email = EXCLUDED.email,
           custom_data = EXCLUDED.custom_data,
           consent_given = EXCLUDED.consent_given,
           consent_at = CASE WHEN EXCLUDED.consent_given THEN NOW() ELSE contacts.consent_at END,
           is_active = TRUE,
           deleted_at = NULL,
           is_opted_out = FALSE,
           updated_at = NOW()
         WHERE contacts.deleted_at IS NOT NULL
         RETURNING id, mobile_number, full_name, email, custom_data, consent_given, is_opted_out, created_at`,
        [
          req.tenantId,
          payload.mobileNumber,
          payload.fullName,
          payload.email || null,
          JSON.stringify(payload.customData),
          payload.consentGiven,
          req.auth.userId,
        ]
      );
      if (inserted.rowCount === 0) {
        throw new AppError('A contact with this mobile number already exists.', {
          statusCode: 409,
          code: 'DUPLICATE_RECORD',
        });
      }
      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'CONTACT_CREATED',
        entityType: 'contact',
        entityId: Number(inserted.rows[0].id),
        metadata: { mobileNumber: inserted.rows[0].mobile_number },
        req,
      });
      return sendSuccess(res, { statusCode: 201, message: 'Contact created.', data: inserted.rows[0] });
    } catch (err) {
      return next(err);
    }
  }
);

router.delete(
  '/:id',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CONTACTS),
  requirePermission(PERMISSIONS.CONTACTS_DELETE),
  async (req, res, next) => {
    try {
      const updated = await query(
        `UPDATE contacts SET is_active = FALSE, deleted_at = NOW(), updated_at = NOW()
         WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL
         RETURNING id`,
        [Number(req.params.id), req.tenantId]
      );
      if (updated.rowCount === 0) {
        throw new AppError('Contact not found.', { statusCode: 404, code: 'CONTACT_NOT_FOUND' });
      }
      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'CONTACT_DELETED',
        entityType: 'contact',
        entityId: Number(updated.rows[0].id),
        req,
      });
      return sendSuccess(res, { message: 'Contact deactivated.' });
    } catch (err) {
      return next(err);
    }
  }
);

router.patch(
  '/:id/opt-out',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CONTACTS),
  requirePermission(PERMISSIONS.CONTACTS_EDIT),
  async (req, res, next) => {
    try {
      const contactId = Number(req.params.id);
      const optedOut = Boolean(req.body?.isOptedOut);
      const updated = await withTransaction(async (tx) => {
        const up = await tx.query(
          `UPDATE contacts SET is_opted_out = $1, updated_at = NOW()
           WHERE id = $2 AND client_id = $3 AND deleted_at IS NULL
           RETURNING id, mobile_number, is_opted_out`,
          [optedOut, contactId, req.tenantId]
        );
        if (up.rowCount === 0) {
          throw new AppError('Contact not found.', { statusCode: 404, code: 'CONTACT_NOT_FOUND' });
        }
        if (optedOut) {
          await tx.query(
            `INSERT INTO opt_out_records (client_id, contact_id, mobile_number, source, reason)
             VALUES ($1, $2, $3, 'admin_toggle', $4)`,
            [req.tenantId, contactId, up.rows[0].mobile_number, req.body?.reason || 'Marked opted-out']
          );
        }
        return up.rows[0];
      });
      return sendSuccess(res, { message: optedOut ? 'Contact opted out.' : 'Opt-out removed.', data: updated });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /contacts/import/validate:
 *   post:
 *     tags: [Contacts]
 *     summary: Validate an uploaded Excel (.xlsx) file row-by-row without inserting
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Validation preview
 */
router.post(
  '/import/validate',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CONTACTS),
  requirePermission(PERMISSIONS.CONTACTS_IMPORT),
  uploadExcel.single('file'),
  async (req, res, next) => {
    try {
      if (!req.file) {
        throw new AppError('Please upload an Excel (.xlsx) file.', { statusCode: 400, code: 'FILE_REQUIRED' });
      }
      const rawHeaderRow = req.body?.headerRow ?? req.query?.headerRow;
      let headerRowOverride = null;
      if (rawHeaderRow !== undefined && rawHeaderRow !== null && rawHeaderRow !== '') {
        headerRowOverride = z.coerce.number().int().min(1).max(100).parse(rawHeaderRow);
      }
      const result = await parseAndValidateExcel(req.file.buffer, req.tenantId, req.file.originalname, {
        headerRowOverride,
      });
      return sendSuccess(res, {
        message: 'Excel file validated.',
        data: {
          ...result,
        },
      });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /contacts/import:
 *   post:
 *     tags: [Contacts]
 *     summary: Import valid rows from an uploaded Excel (.xlsx) file into contacts
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201:
 *         description: Import completed
 */
router.post(
  '/import',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CONTACTS),
  requirePermission(PERMISSIONS.CONTACTS_IMPORT),
  idempotency({ ttl: 86400 }),
  uploadExcel.single('file'),
  async (req, res, next) => {
    try {
      if (!req.file) {
        throw new AppError('Please upload an Excel (.xlsx) file.', { statusCode: 400, code: 'FILE_REQUIRED' });
      }

      const rawHeaderRow = req.body?.headerRow ?? req.query?.headerRow;
      let headerRowOverride = null;
      if (rawHeaderRow !== undefined && rawHeaderRow !== null && rawHeaderRow !== '') {
        headerRowOverride = z.coerce.number().int().min(1).max(100).parse(rawHeaderRow);
      }
      const validation = await parseAndValidateExcel(req.file.buffer, req.tenantId, req.file.originalname, {
        headerRowOverride,
      });
      const validRows = validation.previewRows.filter((r) => r.valid);

      const jobSummary = await withTransaction(async (tx) => {
        const jobRes = await tx.query(
          `INSERT INTO import_jobs (client_id, status, total_rows, valid_rows, invalid_rows, imported_rows, created_by, started_at, completed_at)
           VALUES ($1, 'completed', $2, $3, $4, $5, $6, NOW(), NOW())
           RETURNING id`,
          [req.tenantId, validation.totalRows, validation.validRows, validation.invalidRows, validRows.length, req.auth.userId]
        );
        const jobId = Number(jobRes.rows[0].id);

        if (validRows.length > 0) {
          const contactRows = validRows.map((r) => ({
            mobile: r.mobileNumber,
            name: r.fullName,
            email: r.email || null,
            custom_data: r.customData || {},
            consent_given: r.consentGiven !== false,
            is_opted_out: Boolean(r.isOptedOut),
          }));
          await tx.query(
            `INSERT INTO contacts (client_id, mobile_number, full_name, email, custom_data, consent_given, consent_at, is_opted_out, created_by)
             SELECT $1, x.mobile, x.name, x.email, x.custom_data, x.consent_given, CASE WHEN x.consent_given THEN NOW() ELSE NULL END, x.is_opted_out, $3
             FROM jsonb_to_recordset($2::jsonb) AS x(mobile text, name text, email text, custom_data jsonb, consent_given boolean, is_opted_out boolean)
             ON CONFLICT (client_id, mobile_number) DO UPDATE SET
               full_name = EXCLUDED.full_name,
               email = EXCLUDED.email,
               custom_data = EXCLUDED.custom_data,
               consent_given = EXCLUDED.consent_given,
               consent_at = CASE WHEN EXCLUDED.consent_given THEN NOW() ELSE contacts.consent_at END,
               is_active = TRUE,
               deleted_at = NULL,
               is_opted_out = EXCLUDED.is_opted_out,
               updated_at = NOW()
             WHERE contacts.deleted_at IS NOT NULL`,
            [req.tenantId, JSON.stringify(contactRows), req.auth.userId]
          );
        }

        if (validation.errors.length > 0) {
          const errorRows = validation.errors.map((e) => ({
            row_number: e.rowNumber,
            raw_row: e.rawRow || {},
            error_messages: e.errorMessages || [],
          }));
          await tx.query(
            `INSERT INTO import_job_errors (client_id, import_job_id, row_number, raw_row, error_messages)
             SELECT $1, $2, x.row_number, x.raw_row, x.error_messages
             FROM jsonb_to_recordset($3::jsonb) AS x(row_number int, raw_row jsonb, error_messages jsonb)`,
            [req.tenantId, jobId, JSON.stringify(errorRows)]
          );
        }

        return {
          importJobId: jobId,
          totalRows: validation.totalRows,
          importedRows: validRows.length,
          invalidRows: validation.invalidRows,
          errors: validation.errors,
        };
      });

      await recordAuditLog({
        clientId: req.tenantId,
        actorType: req.auth.actorType,
        actorId: req.auth.userId,
        action: 'CONTACTS_EXCEL_IMPORTED',
        entityType: 'import_job',
        entityId: jobSummary.importJobId,
        metadata: { importedRows: jobSummary.importedRows, invalidRows: jobSummary.invalidRows },
        req,
      });

      return sendSuccess(res, { statusCode: 201, message: 'Excel import completed.', data: jobSummary });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;