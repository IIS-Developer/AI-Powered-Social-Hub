const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 20;

/**
 * Parse standard list-query params: q/search, page, limit, sortBy, sortOrder.
 * sortBy is validated against an explicit allowlist (column -> SQL expression).
 * Never interpolates user input into SQL — callers must use the returned
 * parameterized fragments.
 */
export function parseListQuery(req, { searchColumns = [], sortMap = {}, defaultSort = null, defaultLimit = DEFAULT_LIMIT } = {}) {
  const q = String(req.query.q ?? req.query.search ?? '').trim();
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(req.query.limit, 10) || defaultLimit));
  const offset = (page - 1) * limit;

  let sortColumn = null;
  let sortExpr = null;
  let sortOrder = 'DESC';
  const rawSort = String(req.query.sortBy || '').trim();
  if (rawSort && sortMap[rawSort]) {
    sortColumn = rawSort;
    sortExpr = sortMap[rawSort];
    sortOrder = String(req.query.sortOrder || 'desc').toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
  } else if (defaultSort && sortMap[defaultSort]) {
    sortColumn = defaultSort;
    sortExpr = sortMap[defaultSort];
    sortOrder = 'DESC';
  }

  return { q, page, limit, offset, sortColumn, sortExpr, sortOrder, searchColumns };
}

/**
 * Append ILIKE conditions for q across allowed columns.
 * Returns { clause, params } — params already includes the %q% value.
 */
export function buildSearchClause(q, columns, params) {
  if (!q || !columns.length) return '';
  params.push(`%${q}%`);
  const idx = params.length;
  return ` AND (${columns.map((c) => `${c} ILIKE $${idx}`).join(' OR ')})`;
}

/** ORDER BY fragment from validated sort expr, or fallback. */
export function buildOrderBy(sortExpr, sortOrder, fallback = 'id DESC', tieBreakerCol = null) {
  if (sortExpr) {
    const tieBreaker = tieBreakerCol || (sortExpr.includes('.') ? `${sortExpr.split('.')[0]}.id` : 'id');
    return ` ORDER BY ${sortExpr} ${sortOrder}, ${tieBreaker} DESC`;
  }
  return ` ORDER BY ${fallback}`;
}

/** Standard paginated envelope. */
export function paginatedData(rows, total, { page, limit }) {
  const totalNum = Number(total) || 0;
  return {
    items: rows,
    pagination: {
      page,
      limit,
      total: totalNum,
      totalPages: Math.max(1, Math.ceil(totalNum / limit)),
    },
  };
}

/** Detect whether the client asked for the paginated contract. */
export function wantsPagination(req) {
  return req.query.page !== undefined || req.query.limit !== undefined || req.query.paginated === '1';
}
