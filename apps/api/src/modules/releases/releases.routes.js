import { Router } from 'express';
import { z } from 'zod';
import { ACTOR_TYPES, idParamSchema, USER_ROLES } from '@social-hub/shared';
import { query, withTransaction } from '../../config/db.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { requireRole } from '../../middlewares/permission.middleware.js';
import { listQuerySchema, validate } from '../../middlewares/validate.middleware.js';
import { AppError } from '../../utils/appError.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { parseListQuery, buildSearchClause, buildOrderBy, paginatedData, wantsPagination } from '../../utils/pagination.js';

export const adminReleasesRouter = Router();
export const clientReleasesRouter = Router();

const releaseSchema = z.object({
  version: z.string().trim().min(2).max(40),
  releaseDate: z.string().optional(),
  title: z.string().trim().min(2).max(200),
  notesMarkdown: z.string().trim().min(2),
  highlights: z.array(z.string().trim()).default([]),
  moduleKey: z.string().trim().max(64).optional().nullable(),
  targetType: z.enum(['all_clients', 'client', 'role']).default('all_clients'),
  targetClientIds: z.array(z.number().int().positive()).default([]),
  targetRoleNames: z.array(z.string()).default([]),
  status: z.enum(['draft', 'published', 'unpublished']).default('draft'),
});

const statusPatchSchema = z.object({
  status: z.enum(['draft', 'published', 'unpublished']),
});

adminReleasesRouter.use(authenticate, requireRole(USER_ROLES.SUPER_ADMIN));

/**
 * @openapi
 * /admin/releases:
 *   get:
 *     tags: [Releases]
 *     summary: List all platform releases with view counts (Super Admin)
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Releases list }
 *   post:
 *     tags: [Releases]
 *     summary: Create a draft or published What's New release (Super Admin)
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Release created }
 * /admin/releases/{id}:
 *   put:
 *     tags: [Releases]
 *     summary: Edit a release and its targets (Super Admin)
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Release updated }
 * /admin/releases/{id}/status:
 *   patch:
 *     tags: [Releases]
 *     summary: Publish or unpublish a release (Super Admin)
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Release status updated }
 * /releases/unseen:
 *   get:
 *     tags: [Releases]
 *     summary: Fetch unseen published releases for the current user
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Unseen releases }
 * /releases/{id}/seen:
 *   post:
 *     tags: [Releases]
 *     summary: Mark a release as seen by the current user
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Release marked seen }
 * /releases:
 *   get:
 *     tags: [Releases]
 *     summary: List visible release history for the current user
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Release history }
 */
const releasesListQuerySchema = listQuerySchema(['id', 'title', 'release_date', 'status'], 'release_date');

adminReleasesRouter.get('/', validate({ query: releasesListQuerySchema }), async (req, res, next) => {
  try {
    const lp = parseListQuery(req, {
      sortMap: { id: 'ar.id', title: 'ar.title', release_date: 'ar.release_date', status: 'ar.status' },
      defaultSort: 'release_date',
      defaultLimit: 50,
    });
    const params = [];
    const qClause = buildSearchClause(lp.q, ['ar.title', 'ar.version'], params);
    const paginated = wantsPagination(req) || !!lp.q;

    const selectCols = `ar.*,
              (SELECT COUNT(*)::int FROM user_release_views urv WHERE urv.release_id = ar.id) AS view_count,
              COALESCE(
                (SELECT json_agg(json_build_object('targetType', rt.target_type, 'clientId', rt.client_id, 'roleName', rt.role_name))
                 FROM release_targets rt WHERE rt.release_id = ar.id),
                '[]'::json
              ) AS targets`;
    const fromJoin = 'FROM app_releases ar';

    if (paginated) {
      const countRes = await query(`SELECT COUNT(*)::int AS total ${fromJoin} WHERE TRUE${qClause}`, params);
      const rowsRes = await query(
        `SELECT ${selectCols} ${fromJoin} WHERE TRUE${qClause}${buildOrderBy(lp.sortExpr, lp.sortOrder, 'ar.release_date DESC, ar.id DESC')} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, lp.limit, lp.offset]
      );
      return sendSuccess(res, {
        message: 'Releases retrieved.',
        data: paginatedData(rowsRes.rows, countRes.rows[0]?.total, lp),
      });
    }

    const resList = await query(
      `SELECT ${selectCols} ${fromJoin} ORDER BY ar.release_date DESC, ar.id DESC`
    );
    return sendSuccess(res, { message: 'Releases retrieved.', data: resList.rows });
  } catch (err) {
    return next(err);
  }
});

adminReleasesRouter.post('/', validate({ body: releaseSchema }), async (req, res, next) => {
  try {
    const payload = releaseSchema.parse(req.body);
    const created = await withTransaction(async (tx) => {
      const ins = await tx.query(
        `INSERT INTO app_releases (version, release_date, title, notes_markdown, highlights, module_key, status, published_at, created_by)
         VALUES ($1, COALESCE($2::date, CURRENT_DATE), $3, $4, $5::jsonb, $6, $7, CASE WHEN $7 = 'published' THEN NOW() ELSE NULL END, $8)
         RETURNING *`,
        [
          payload.version,
          payload.releaseDate || null,
          payload.title,
          payload.notesMarkdown,
          JSON.stringify(payload.highlights),
          payload.moduleKey || null,
          payload.status,
          req.auth.userId,
        ]
      );
      const release = ins.rows[0];

      if (payload.targetType === 'client' && payload.targetClientIds.length > 0) {
        for (const cid of payload.targetClientIds) {
          await tx.query(
            `INSERT INTO release_targets (release_id, target_type, client_id) VALUES ($1, 'client', $2)`,
            [release.id, cid]
          );
        }
      } else if (payload.targetType === 'role' && payload.targetRoleNames.length > 0) {
        for (const rname of payload.targetRoleNames) {
          await tx.query(
            `INSERT INTO release_targets (release_id, target_type, role_name) VALUES ($1, 'role', $2)`,
            [release.id, rname]
          );
        }
      } else {
        await tx.query(
          `INSERT INTO release_targets (release_id, target_type) VALUES ($1, 'all_clients')`,
          [release.id]
        );
      }

      return release;
    });
    return sendSuccess(res, { statusCode: 201, message: 'Release created.', data: created });
  } catch (err) {
    return next(err);
  }
});

adminReleasesRouter.put('/:id', validate({ params: idParamSchema, body: releaseSchema }), async (req, res, next) => {
  try {
    const releaseId = Number(req.params.id);
    const payload = releaseSchema.partial().parse(req.body);

    const updated = await withTransaction(async (tx) => {
      const hasModuleKey = payload.moduleKey !== undefined;
      const up = await tx.query(
        `UPDATE app_releases
         SET version = COALESCE($1, version),
             release_date = COALESCE($2::date, release_date),
             title = COALESCE($3, title),
             notes_markdown = COALESCE($4, notes_markdown),
             highlights = COALESCE($5::jsonb, highlights),
             module_key = CASE WHEN $8::boolean THEN $6 ELSE module_key END,
             status = COALESCE($9, status),
             published_at = CASE WHEN $9 = 'published' THEN COALESCE(published_at, NOW()) ELSE published_at END,
             updated_at = NOW()
         WHERE id = $7
         RETURNING *`,
        [
          payload.version ?? null,
          payload.releaseDate ?? null,
          payload.title ?? null,
          payload.notesMarkdown ?? null,
          payload.highlights ? JSON.stringify(payload.highlights) : null,
          hasModuleKey ? payload.moduleKey : null,
          releaseId,
          hasModuleKey,
          payload.status ?? null,
        ]
      );
      if (up.rowCount === 0) throw new AppError('Release not found.', { statusCode: 404, code: 'RELEASE_NOT_FOUND' });

      if (payload.targetType) {
        await tx.query(`DELETE FROM release_targets WHERE release_id = $1`, [releaseId]);
        if (payload.targetType === 'client' && payload.targetClientIds?.length) {
          for (const cid of payload.targetClientIds) {
            await tx.query(`INSERT INTO release_targets (release_id, target_type, client_id) VALUES ($1, 'client', $2)`, [releaseId, cid]);
          }
        } else if (payload.targetType === 'role' && payload.targetRoleNames?.length) {
          for (const rname of payload.targetRoleNames) {
            await tx.query(`INSERT INTO release_targets (release_id, target_type, role_name) VALUES ($1, 'role', $2)`, [releaseId, rname]);
          }
        } else {
          await tx.query(`INSERT INTO release_targets (release_id, target_type) VALUES ($1, 'all_clients')`, [releaseId]);
        }
      }

      return up.rows[0];
    });

    return sendSuccess(res, { message: 'Release updated.', data: updated });
  } catch (err) {
    return next(err);
  }
});

adminReleasesRouter.patch('/:id/status', validate({ params: idParamSchema, body: statusPatchSchema }), async (req, res, next) => {
  try {
    const { status } = statusPatchSchema.parse(req.body);
    const up = await query(
      `UPDATE app_releases
       SET status = $1,
           published_at = CASE WHEN $1 = 'published' THEN COALESCE(published_at, NOW()) ELSE published_at END,
           updated_at = NOW()
       WHERE id = $2 RETURNING *`,
      [status, Number(req.params.id)]
    );
    if (up.rowCount === 0) throw new AppError('Release not found.', { statusCode: 404, code: 'RELEASE_NOT_FOUND' });
    return sendSuccess(res, { message: `Release status updated to ${status}.`, data: up.rows[0] });
  } catch (err) {
    return next(err);
  }
});

// Client-facing & logged-in user endpoints
async function fetchVisibleReleases(auth, onlyUnseen) {
  if (auth.actorType === ACTOR_TYPES.SUPER_ADMIN) {
    const res = await query(
      `SELECT * FROM app_releases WHERE status = 'published' ORDER BY published_at DESC, id DESC`
    );
    return onlyUnseen ? [] : res.rows;
  }

  const res = await query(
    `SELECT DISTINCT ar.*
     FROM app_releases ar
     LEFT JOIN release_targets rt ON rt.release_id = ar.id
     WHERE ar.status = 'published'
       AND (
         rt.id IS NULL
         OR rt.target_type = 'all_clients'
         OR (rt.target_type = 'client' AND rt.client_id = $1)
         OR (rt.target_type = 'role' AND rt.role_name = $2)
       )
       AND (
         ar.module_key IS NULL
         OR ar.module_key = ANY($3::text[])
       )
       ${onlyUnseen ? 'AND NOT EXISTS (SELECT 1 FROM user_release_views urv WHERE urv.release_id = ar.id AND urv.user_id = $4)' : ''}
     ORDER BY ar.published_at DESC, ar.id DESC`,
    onlyUnseen
      ? [auth.clientId, auth.role, auth.enabledModules || [], auth.userId]
      : [auth.clientId, auth.role, auth.enabledModules || []]
  );
  return res.rows;
}

clientReleasesRouter.get('/unseen', authenticate, validate({ noInput: true }), async (req, res, next) => {
  try {
    const rows = await fetchVisibleReleases(req.auth, true);
    return sendSuccess(res, { message: 'Unseen releases retrieved.', data: rows });
  } catch (err) {
    return next(err);
  }
});

clientReleasesRouter.post('/:id/seen', authenticate, validate({ params: idParamSchema }), async (req, res, next) => {
  try {
    if (req.auth.actorType === ACTOR_TYPES.CLIENT_USER) {
      await query(
        `INSERT INTO user_release_views (release_id, client_id, user_id)
         VALUES ($1, $2, $3) ON CONFLICT (release_id, user_id) DO NOTHING`,
        [Number(req.params.id), req.auth.clientId, req.auth.userId]
      );
    }
    return sendSuccess(res, { message: 'Release marked as seen.' });
  } catch (err) {
    return next(err);
  }
});

clientReleasesRouter.get('/', authenticate, validate({ noInput: true }), async (req, res, next) => {
  try {
    const rows = await fetchVisibleReleases(req.auth, false);
    return sendSuccess(res, { message: 'Release history retrieved.', data: rows });
  } catch (err) {
    return next(err);
  }
});
