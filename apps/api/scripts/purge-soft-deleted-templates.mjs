// One-off purge: hard-deletes soft-deleted pdf_templates (deleted_at IS NOT NULL)
// plus all dependent rows and physical files. Companion to purge-premade-templates.mjs.
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STORAGE_ROOT = path.join(__dirname, '..', 'storage');
const client = new pg.Client({
  connectionString: process.env.DATABASE_URL || 'postgresql://postgres:admin123@localhost:5432/ai_social_hub',
});

await client.connect();
try {
  await client.query('BEGIN');
  const prem = await client.query('SELECT id, client_id, name FROM pdf_templates WHERE deleted_at IS NOT NULL');
  const ids = prem.rows.map((r) => Number(r.id));
  console.log(`Soft-deleted templates to purge: ${ids.length}`);
  if (!ids.length) {
    console.log('Nothing to do.');
    await client.query('COMMIT');
    await client.end();
    process.exit(0);
  }

  const docs = await client.query(
    'SELECT id, file_storage_id FROM generated_documents WHERE pdf_template_id = ANY($1)',
    [ids]
  );
  const docIds = docs.rows.map((r) => Number(r.id));
  const fsIds = new Set(docs.rows.map((r) => r.file_storage_id).filter(Boolean).map(Number));

  if (docIds.length) {
    const d = await client.query('DELETE FROM document_delivery WHERE generated_document_id = ANY($1)', [docIds]);
    console.log('document_delivery:', d.rowCount);
  }
  const g = await client.query('DELETE FROM generated_documents WHERE pdf_template_id = ANY($1)', [ids]);
  console.log('generated_documents:', g.rowCount);
  const j = await client.query('DELETE FROM pdf_generation_jobs WHERE pdf_template_id = ANY($1)', [ids]);
  console.log('pdf_generation_jobs:', j.rowCount);
  const m = await client.query('DELETE FROM pdf_field_mappings WHERE pdf_template_id = ANY($1)', [ids]);
  console.log('pdf_field_mappings:', m.rowCount);
  await client.query('UPDATE pdf_templates SET current_version_id = NULL WHERE id = ANY($1)', [ids]);
  const ver = await client.query('SELECT file_storage_id FROM pdf_template_versions WHERE pdf_template_id = ANY($1)', [ids]);
  ver.rows.forEach((r) => { if (r.file_storage_id) fsIds.add(Number(r.file_storage_id)); });
  const v = await client.query('DELETE FROM pdf_template_versions WHERE pdf_template_id = ANY($1)', [ids]);
  console.log('pdf_template_versions:', v.rowCount);
  const a = await client.query('DELETE FROM pdf_template_assets WHERE pdf_template_id = ANY($1)', [ids]);
  console.log('pdf_template_assets:', a.rowCount);
  const pt = await client.query('DELETE FROM pdf_templates WHERE id = ANY($1)', [ids]);
  console.log('pdf_templates:', pt.rowCount);

  const fsRows = fsIds.size
    ? await client.query('SELECT id, bucket_or_root, relative_path FROM file_storage WHERE id = ANY($1)', [[...fsIds]])
    : { rows: [] };
  const paths = fsRows.rows.map((r) => path.join(STORAGE_ROOT, String(r.relative_path).replace(/\\/g, '/')));
  const f = fsIds.size
    ? await client.query('DELETE FROM file_storage WHERE id = ANY($1)', [[...fsIds]])
    : { rowCount: 0 };
  console.log('file_storage:', f.rowCount);

  await client.query('COMMIT');

  let removed = 0;
  for (const p of paths) {
    try {
      if (fs.existsSync(p)) { fs.unlinkSync(p); removed++; }
    } catch (e) {
      console.log('file delete fail:', p, e.message);
    }
  }
  console.log(`physical files removed: ${removed} of ${paths.length}`);

  const left = await client.query('SELECT client_id, count(*) FROM pdf_templates GROUP BY client_id ORDER BY client_id');
  console.log('Remaining pdf_templates:', left.rows);
} catch (e) {
  await client.query('ROLLBACK');
  console.error('ROLLED BACK:', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
