import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOrderBy, parseListQuery } from '../src/utils/pagination.js';

test('buildOrderBy uses explicit tieBreakerCol to avoid missing or ambiguous id columns', () => {
  assert.equal(
    buildOrderBy('dal.status', 'ASC', 'dal.event_at DESC', 'dal.log_id'),
    ' ORDER BY dal.status ASC, dal.log_id DESC'
  );
  assert.equal(
    buildOrderBy('contact_count', 'DESC', 'c.id ASC', 'c.id'),
    ' ORDER BY contact_count DESC, c.id DESC'
  );
  assert.equal(
    buildOrderBy(null, 'DESC', 'dal.event_at DESC', 'dal.log_id'),
    ' ORDER BY dal.event_at DESC'
  );
});

test('parseListQuery falls back to defaultSort when sortBy is omitted (3rd click clear)', () => {
  const lp = parseListQuery(
    { query: { page: '1', limit: '20' } },
    { sortMap: { full_name: 'full_name', id: 'id' }, defaultSort: 'id' }
  );
  assert.equal(lp.sortColumn, 'id');
  assert.equal(lp.sortExpr, 'id');
  assert.equal(lp.sortOrder, 'DESC');
});
