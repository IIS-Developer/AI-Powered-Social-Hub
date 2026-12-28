#!/usr/bin/env node
/**
 * Optional Cloudinary WebP backfill script.
 * Dry-run by default — reports candidate non-WebP image URLs in `campaigns`
 * and estimates savings. Pass `--apply` to convert and update records.
 *
 * Usage:
 *   node scripts/backfill-webp.mjs
 *   node scripts/backfill-webp.mjs --apply
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../apps/api/.env') });

const apply = process.argv.includes('--apply');

async function main() {
  const { pool } = await import('../apps/api/src/config/db.js');
  const { fetchBufferFromUrl, isCloudinaryEnabled, uploadMediaBuffer } = await import(
    '../apps/api/src/config/cloudinary.js'
  );

  if (!isCloudinaryEnabled()) {
    console.error('[backfill-webp] Cloudinary is not configured.');
    process.exitCode = 1;
    return;
  }

  const res = await pool.query(
    `SELECT id, client_id, media_url, media_mime
     FROM campaigns
     WHERE media_type = 'image'
       AND media_url IS NOT NULL
       AND media_url NOT LIKE '%.webp%'`
  );

  console.log(`[backfill-webp] Mode: ${apply ? 'APPLY' : 'DRY-RUN'} | Candidates: ${res.rowCount}`);

  let totalBefore = 0;
  let totalAfter = 0;
  let converted = 0;

  for (const row of res.rows) {
    try {
      const buf = await fetchBufferFromUrl(row.media_url);
      totalBefore += buf.length;
      if (!apply) {
        const estAfter = Math.round(buf.length * 0.45);
        totalAfter += estAfter;
        console.log(`  [dry-run] campaign #${row.id}: ${Math.round(buf.length / 1024)} KB -> ~${Math.round(estAfter / 1024)} KB`);
        continue;
      }
      const uploaded = await uploadMediaBuffer({
        buffer: buf,
        folder: 'social-hub/campaigns',
        publicId: `camp-${row.client_id}-webp-${row.id}`,
        resourceType: 'image',
      });
      totalAfter += Number(uploaded.bytes || buf.length);
      await pool.query(
        `UPDATE campaigns SET media_url = $1, media_mime = 'image/webp' WHERE id = $2`,
        [uploaded.secureUrl, row.id]
      );
      converted += 1;
      console.log(`  [applied] campaign #${row.id}: ${Math.round(buf.length / 1024)} KB -> ${Math.round((uploaded.bytes || 0) / 1024)} KB`);
    } catch (err) {
      console.warn(`  [skip] campaign #${row.id}:`, err?.message || err);
    }
  }

  const savedKb = Math.round((totalBefore - totalAfter) / 1024);
  console.log(`[backfill-webp] Done. Converted: ${converted}. Estimated/actual savings: ${savedKb} KB.`);
  await pool.end();
}

main().catch((err) => {
  console.error('[backfill-webp] Failed:', err);
  process.exitCode = 1;
});
