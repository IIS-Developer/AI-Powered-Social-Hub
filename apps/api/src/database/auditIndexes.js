import { pool } from '../config/db.js';

const QUERIES = [
  {
    name: 'Contacts list (tenant-scoped)',
    sql: `EXPLAIN (FORMAT JSON) SELECT * FROM contacts WHERE client_id = $1 AND deleted_at IS NULL ORDER BY id DESC LIMIT 50`,
    params: [1],
  },
  {
    name: 'Contacts partial name search (ILIKE)',
    sql: `EXPLAIN (FORMAT JSON) SELECT * FROM contacts WHERE client_id = $1 AND full_name ILIKE '%a%' LIMIT 50`,
    params: [1],
  },
  {
    name: 'Campaign pending/failed recipients',
    sql: `EXPLAIN (FORMAT JSON) SELECT * FROM campaign_recipients WHERE client_id = $1 AND campaign_id = $2 AND status IN ('pending','failed')`,
    params: [1, 1],
  },
  {
    name: 'Messages recent history',
    sql: `EXPLAIN (FORMAT JSON) SELECT * FROM messages WHERE client_id = $1 ORDER BY id DESC LIMIT 100`,
    params: [1],
  },
  {
    name: 'Audit logs recent history',
    sql: `EXPLAIN (FORMAT JSON) SELECT * FROM audit_logs WHERE client_id = $1 ORDER BY created_at DESC LIMIT 100`,
    params: [1],
  },
];

function summarizePlan(node) {
  if (!node) return [];
  const list = [`${node['Node Type']}${node['Index Name'] ? ` (${node['Index Name']})` : ''}`];
  if (Array.isArray(node.Plans)) {
    node.Plans.forEach((p) => list.push(...summarizePlan(p)));
  }
  return list;
}

async function runAudit() {
  console.log('[Index Audit] Running EXPLAIN (FORMAT JSON) on representative queries...');
  for (const q of QUERIES) {
    const res = await pool.query(q.sql, q.params);
    const plan = res.rows[0]?.['QUERY PLAN']?.[0]?.Plan;
    const nodes = summarizePlan(plan);
    const hasSeqScan = nodes.some((n) => n.startsWith('Seq Scan'));
    console.log(`- ${q.name}: ${nodes.join(' -> ')} [seqScan=${hasSeqScan}]`);
  }
  await pool.end();
}

runAudit().catch(async (err) => {
  console.error('[Index Audit] Failed:', err.message);
  await pool.end();
  process.exitCode = 1;
});
