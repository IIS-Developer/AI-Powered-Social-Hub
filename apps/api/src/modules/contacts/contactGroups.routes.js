import { Router } from 'express';
import { z } from 'zod';
import { idParamSchema, MODULE_KEYS, PERMISSIONS, positiveIdSchema } from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { requireModule, requirePermission } from '../../middlewares/permission.middleware.js';
import { requireTenant } from '../../middlewares/tenant.middleware.js';
import { listQuerySchema, validate } from '../../middlewares/validate.middleware.js';
import { AppError } from '../../utils/appError.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { parseListQuery, buildSearchClause, buildOrderBy, paginatedData, wantsPagination } from '../../utils/pagination.js';

const router = Router();

const createGroupSchema = z.object({
  name: z.string().trim().min(1).max(150),
  description: z.string().max(400).optional(),
  contactIds: z.array(z.number().int().positive()).default([]),
});

const addMembersSchema = z.object({
  contactIds: z.array(z.number().int().positive()).min(1),
});

/**
 * @openapi
 * /contact-groups:
 *   get:
 *     tags: [Contacts]
 *     summary: List contact groups with member counts
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Contact groups list }
 *   post:
 *     tags: [Contacts]
 *     summary: Create a contact group with optional initial members
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Contact group created }
 * /contact-groups/{id}/members:
 *   post:
 *     tags: [Contacts]
 *     summary: Add contacts to a group
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Members added }
 */
const groupsListQuerySchema = listQuerySchema(['id', 'name', 'created_at', 'member_count'], 'id');
const groupMemberParamsSchema = z.object({ id: positiveIdSchema, contactId: positiveIdSchema });

router.get(
  '/',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CONTACTS),
  requirePermission(PERMISSIONS.CONTACTS_VIEW),
  validate({ query: groupsListQuerySchema }),
  async (req, res, next) => {
    try {
      const lp = parseListQuery(req, {
        sortMap: { id: 'cg.id', name: 'cg.name', created_at: 'cg.created_at', member_count: 'member_count' },
        defaultSort: 'id',
        defaultLimit: 50,
      });
      const params = [req.tenantId];
      let where = 'cg.client_id = $1 AND cg.deleted_at IS NULL';
      if (lp.q) {
        params.push(`%${lp.q}%`);
        where += ` AND cg.name ILIKE $${params.length}`;
      }
      const paginated = wantsPagination(req) || !!lp.q;
      const orderBy = buildOrderBy(lp.sortExpr, lp.sortOrder, 'cg.id DESC');

      if (paginated) {
        const countRes = await query(`SELECT COUNT(*)::int AS total FROM contact_groups cg WHERE ${where}`, params);
        const rowsRes = await query(
          `SELECT cg.id, cg.name, cg.description, cg.created_at,
                  COUNT(cgm.id)::int AS member_count
           FROM contact_groups cg
           LEFT JOIN contact_group_members cgm ON cgm.group_id = cg.id AND cgm.client_id = cg.client_id
           WHERE ${where}
           GROUP BY cg.id
           ${orderBy} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, lp.limit, lp.offset]
        );
        return sendSuccess(res, {
          message: 'Contact groups retrieved.',
          data: paginatedData(rowsRes.rows, countRes.rows[0]?.total, lp),
        });
      }

      const groupsRes = await query(
        `SELECT cg.id, cg.name, cg.description, cg.created_at,
                COUNT(cgm.id)::int AS member_count
         FROM contact_groups cg
         LEFT JOIN contact_group_members cgm ON cgm.group_id = cg.id AND cgm.client_id = cg.client_id
         WHERE cg.client_id = $1 AND cg.deleted_at IS NULL
         GROUP BY cg.id
         ORDER BY cg.id DESC`,
        [req.tenantId]
      );
      return sendSuccess(res, { message: 'Contact groups retrieved.', data: groupsRes.rows });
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
  validate({ body: createGroupSchema }),
  async (req, res, next) => {
    try {
      const payload = createGroupSchema.parse(req.body);
      const dupGroup = await query(
        `SELECT id FROM contact_groups WHERE client_id = $1 AND LOWER(name) = LOWER($2) AND deleted_at IS NULL LIMIT 1`,
        [req.tenantId, payload.name.trim()]
      );
      if (dupGroup.rowCount > 0) {
        throw new AppError('A contact group with this name already exists.', {
          statusCode: 409,
          code: 'ALREADY_REGISTERED',
          field: 'name',
        });
      }
      const created = await withTransaction(async (tx) => {
        const ins = await tx.query(
          `INSERT INTO contact_groups (client_id, name, description, created_by)
           VALUES ($1, $2, $3, $4) RETURNING *`,
          [req.tenantId, payload.name, payload.description || null, req.auth.userId]
        );
        const group = ins.rows[0];
        if (payload.contactIds.length > 0) {
          await tx.query(
            `INSERT INTO contact_group_members (client_id, group_id, contact_id)
             SELECT $1, $2, c.id FROM contacts c
             WHERE c.client_id = $1 AND c.id = ANY($3::bigint[]) AND c.deleted_at IS NULL
             ON CONFLICT DO NOTHING`,
            [req.tenantId, group.id, payload.contactIds]
          );
        }
        return group;
      });
      return sendSuccess(res, { statusCode: 201, message: 'Contact group created.', data: created });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/:id/members',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CONTACTS),
  requirePermission(PERMISSIONS.CONTACTS_EDIT),
  validate({ params: idParamSchema, body: addMembersSchema }),
  async (req, res, next) => {
    try {
      const groupId = Number(req.params.id);
      const { contactIds } = addMembersSchema.parse(req.body);
      const exists = await query(
        `SELECT id FROM contact_groups WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL`,
        [groupId, req.tenantId]
      );
      if (exists.rowCount === 0) {
        throw new AppError('Contact group not found.', { statusCode: 404, code: 'GROUP_NOT_FOUND' });
      }
      await query(
        `INSERT INTO contact_group_members (client_id, group_id, contact_id)
         SELECT $1, $2, c.id FROM contacts c
         WHERE c.client_id = $1 AND c.id = ANY($3::bigint[]) AND c.deleted_at IS NULL
         ON CONFLICT DO NOTHING`,
        [req.tenantId, groupId, contactIds]
      );
      return sendSuccess(res, { message: 'Contacts added to group.' });
    } catch (err) {
      return next(err);
    }
  }
);

/**
 * @openapi
 * /contact-groups/{id}:
 *   put:
 *     tags: [Contacts]
 *     summary: Rename a contact group
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Group renamed }
 *   delete:
 *     tags: [Contacts]
 *     summary: Delete a contact group (members are NOT deleted)
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Group deleted }
 * /contact-groups/{id}/members/{contactId}:
 *   delete:
 *     tags: [Contacts]
 *     summary: Remove one contact from a group without deleting the contact
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *       - in: path
 *         name: contactId
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Member removed }
 */
const updateGroupSchema = z.object({
  name: z.string().trim().min(1).max(150),
  description: z.string().max(400).optional().or(z.literal('')),
});

router.put(
  '/:id',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CONTACTS),
  requirePermission(PERMISSIONS.CONTACTS_EDIT),
  validate({ params: idParamSchema, body: updateGroupSchema }),
  async (req, res, next) => {
    try {
      const groupId = Number(req.params.id);
      const payload = updateGroupSchema.parse(req.body);
      const dupGroup = await query(
        `SELECT id FROM contact_groups WHERE client_id = $1 AND LOWER(name) = LOWER($2) AND id <> $3 AND deleted_at IS NULL LIMIT 1`,
        [req.tenantId, payload.name.trim(), groupId]
      );
      if (dupGroup.rowCount > 0) {
        throw new AppError('A contact group with this name already exists.', {
          statusCode: 409,
          code: 'ALREADY_REGISTERED',
          field: 'name',
        });
      }
      const updated = await query(
        `UPDATE contact_groups
         SET name = $1,
             description = CASE WHEN $2 = '' THEN NULL ELSE COALESCE($2, description) END,
             updated_at = NOW()
         WHERE id = $3 AND client_id = $4 AND deleted_at IS NULL
         RETURNING id, name, description`,
        [payload.name, payload.description ?? null, groupId, req.tenantId]
      );
      if (updated.rowCount === 0) {
        throw new AppError('Contact group not found.', { statusCode: 404, code: 'GROUP_NOT_FOUND' });
      }
      return sendSuccess(res, { message: 'Group renamed.', data: updated.rows[0] });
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
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const groupId = Number(req.params.id);
      // Soft-delete the group and cascade-remove all memberships.
      // Contacts themselves are NEVER deleted.
      await withTransaction(async (tx) => {
        const del = await tx.query(
          `UPDATE contact_groups SET deleted_at = NOW(), is_active = FALSE, updated_at = NOW()
           WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL
           RETURNING id`,
          [groupId, req.tenantId]
        );
        if (del.rowCount === 0) {
          throw new AppError('Contact group not found.', { statusCode: 404, code: 'GROUP_NOT_FOUND' });
        }
        // Remove all memberships so group is clean if it is ever hard-deleted later.
        await tx.query(
          `DELETE FROM contact_group_members WHERE group_id = $1 AND client_id = $2`,
          [groupId, req.tenantId]
        );
      });
      return sendSuccess(res, { message: 'Group deleted. Contacts were not affected.' });
    } catch (err) {
      return next(err);
    }
  }
);

router.delete(
  '/:id/members/:contactId',
  authenticate,
  requireTenant,
  requireModule(MODULE_KEYS.CONTACTS),
  requirePermission(PERMISSIONS.CONTACTS_EDIT),
  validate({ params: groupMemberParamsSchema }),
  async (req, res, next) => {
    try {
      const groupId = Number(req.params.id);
      const contactId = Number(req.params.contactId);
      // Verify group belongs to this tenant
      const groupCheck = await query(
        `SELECT id FROM contact_groups WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL`,
        [groupId, req.tenantId]
      );
      if (groupCheck.rowCount === 0) {
        throw new AppError('Contact group not found.', { statusCode: 404, code: 'GROUP_NOT_FOUND' });
      }
      const removed = await query(
        `DELETE FROM contact_group_members
         WHERE group_id = $1 AND contact_id = $2 AND client_id = $3
         RETURNING id`,
        [groupId, contactId, req.tenantId]
      );
      if (removed.rowCount === 0) {
        throw new AppError('Contact is not a member of this group.', { statusCode: 404, code: 'MEMBER_NOT_FOUND' });
      }
      return sendSuccess(res, { message: 'Contact removed from group. Contact record was not deleted.' });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
