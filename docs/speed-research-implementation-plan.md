# Speed Research — Implementation Plan & Agent Prompt

**Date:** 2026-12-15 · **Status:** Research complete, ready to implement
**Techniques covered:** Lookup/caching · Indexing · Binary format · Compression (zip/unzip)

---

## PART 1 — RESEARCH FINDINGS (what each technique means, verified against this codebase)

### 1. Lookup / Caching — avoid recomputing the same answer

| Finding | Evidence |
|---|---|
| ✅ Already implemented | `apps/web/src/services/apiClient.js` — 15s GET cache + inflight dedupe per client scope; `contactByMobile`/`byDigits` Maps in `campaigns.routes.js` & `pdfGeneration.routes.js` (O(1) contact resolution instead of per-row queries); 60 `client_id`-first DB indexes |
| ❌ Gap | `apps/api/src/middlewares/auth.middleware.js` runs **4 DB queries on every authenticated request** (session check, user+client join, permissions CTE, modules). No caching layer exists despite Redis being deployed. |
| ❌ Gap | `requireModule`/`requirePermission` re-evaluate arrays per request — cheap but redundant after auth loads them once. |

### 2. Indexing — B-tree/GIN structures so Postgres never seq-scans

Verified index inventory from `001_initial_schema.sql` — coverage is **already strong**:

- ✅ `contacts`: `UNIQUE(client_id, mobile_number)` + `idx_contacts_client_active` + **`GIN(custom_data)` already exists** (`idx_contacts_custom_data_gin`)
- ✅ `campaign_recipients(client_id, campaign_id, status)`, `messages(client_id, campaign_id, status)`, `document_delivery` unique ID-lock, `audit_logs(client_id, created_at DESC)`, `login_history`, `import_jobs`, `pdf_generation_jobs`, `generated_documents` — all covered
- ❌ **Gap:** `contacts.full_name` / `email` search has no index and no trigram index — `ILIKE '%term%'` queries seq-scan within the tenant (bounded today, degrades with data growth)
- ❌ No `pg_trgm` extension enabled — needed if partial-name search is added
- ⚠️ Rule: **measure before adding** — `EXPLAIN ANALYZE` on hot queries; Postgres already picks indexes well here

### 3. Binary Format — bytes on the wire instead of parsed text

| Finding | Evidence |
|---|---|
| ✅ Already implemented | PDFs flow as `Buffer` end-to-end (multer memoryStorage → `fs.writeFile` → `res.send(bytes)` → WhatsApp `sendDocument`); `apiDownloadBlob` returns `res.blob()`; `.xlsx` handled as zip binary via `loadSpreadsheetWorksheet` |
| ⚠️ Optional gain | Large JSON list endpoints (`/contacts` unbounded, `/pdf/documents` LIMIT 200, campaign report recipients) could offer CSV/Parquet-style binary export for very large tenants — **low priority at current scale** |

### 4. Compression / Unzip — shrink transfer & storage

| Finding | Evidence |
|---|---|
| ❌ **Gap (biggest quick win)** | `apps/api/src/app.js` has helmet/cors/morgan but **no `compression` middleware** — every JSON response (including 200-row document lists, campaign reports) goes out uncompressed |
| ✅ Already implemented | `jszip` builds batch-PDF ZIPs for `/pdf/jobs/:id/download-all`; Postgres TOAST auto-compresses large values; `.xlsx` is inherently zipped XML |
| ❌ Gap | `apps/web` heavy client pages are eagerly bundled per-route: `template-studio/page.jsx` (**3,115 lines**, pulls pdfjs-dist) and `whatsapp/page.jsx` (**1,516 lines**) — no `next/dynamic` usage anywhere in `src/` |
| ⚠️ Note | Generated PDFs are already compressed internally — do NOT recompress them |

---

## PART 2 — IMPLEMENTATION PROMPT (copy-paste into agent session)

```
You are optimizing the AI Powered Social Hub monorepo for speed. Apply the four
techniques below IN THIS ORDER. Do not refactor unrelated code. Keep all existing
API contracts backward compatible. Verify with `npm run build`, `npm test`, and
`npm run db:verify` at the end.

=== TASK 1 — HTTP COMPRESSION (highest impact, smallest change) ===

1. `cd apps/api && npm install compression` (pin a version ≥7 days old).
2. In `apps/api/src/app.js`, add `import compression from 'compression'` and
   `app.use(compression({ threshold: 1024 }))` BEFORE `express.json()`.
   - Skip compression for PDF/binary responses: the middleware already skips
     responses with `Content-Type: application/pdf` via default filter, but
     verify `res.send(bytes)` PDF downloads still stream correctly.
3. Add `compression` types if using TS — N/A (plain JS).

=== TASK 2 — AUTH CONTEXT CACHE (saves 4 DB queries per request) ===

File: `apps/api/src/middlewares/auth.middleware.js`

1. Add a small in-process LRU cache (Map with TTL ~60s, max ~500 entries) keyed by
   `${actorType}:${sub}` storing `{ permissions, enabledModules }`.
2. Wrap the two trailing queries (permRes CTE + modRes) in the cache lookup.
   - On cache miss: run both queries, store result.
   - On hit: reuse arrays.
3. INVALIDATION (critical — stale permissions = security bug):
   - In `apps/api/src/modules/users/users.routes.js` wherever
     `user_permission_overrides` or `user_roles` are mutated, and wherever a
     user's role/modules change — delete the cache entry for that userId.
   - In `apps/api/src/modules/admin/admin.routes.js` `PUT /clients/:id/modules`
     — clear ALL cache entries for that client (simplest: expose
     `invalidateAuthContextCache(clientId?)` from a new
     `apps/api/src/services/authContextCache.js`; when clientId given, drop
     entries whose stored clientId matches; else clear all).
   - Export the cache helpers from the service file; auth.middleware imports them.
4. Keep `req.auth.permissions` / `enabledModules` shape identical — zero route changes.

=== TASK 3 — FRONTEND CODE SPLITTING ===

Files: `apps/web/src/app/template-studio/page.jsx`, `apps/web/src/app/whatsapp/page.jsx`

1. These are `'use client'` pages. Convert each default export into a thin
   wrapper: rename the existing component to `TemplateStudioInner` /
   `WhatsAppInner` (or move to `page.client.jsx`), then in `page.jsx`:
   ```jsx
   import dynamic from 'next/dynamic';
   const TemplateStudioInner = dynamic(() => import('./page.client'), { ssr: false, loading: () => <Spin fullscreen /> });
   export default function Page() { return <TemplateStudioInner />; }
   ```
   (pdfjs-dist worker must keep working — verify preview still renders.)
2. In `apps/web/src/components/AppShell.jsx` (or wherever route-level heavy
   imports live), ensure no static import of the heavy pages remains.
3. Do NOT dynamic-import antd itself — already optimized via
   `optimizePackageImports` in `next.config.mjs`.

=== TASK 4 — INDEXING AUDIT (measure first, add only if needed) ===

1. Write `apps/api/src/database/auditIndexes.js` (or extend `verifyWorkflow.js`
   behind a flag) that runs `EXPLAIN (FORMAT JSON)` on these representative
   queries and prints whether each uses an index or seq-scans:
   - `SELECT * FROM contacts WHERE client_id=$1 AND deleted_at IS NULL ORDER BY id DESC LIMIT 50`
   - `SELECT * FROM contacts WHERE client_id=$1 AND full_name ILIKE '%a%' LIMIT 50`
   - `SELECT * FROM campaign_recipients WHERE client_id=$1 AND campaign_id=$2 AND status IN ('pending','failed')`
   - `SELECT * FROM messages WHERE client_id=$1 ORDER BY id DESC LIMIT 100`
   - `SELECT * FROM audit_logs WHERE client_id=$1 ORDER BY created_at DESC LIMIT 100`
2. Run it against the dev DB (`npm run db:audit-indexes` script).
3. ONLY if a query seq-scans on meaningful data, add a NEW migration
   `apps/api/src/database/migrations/002_perf_indexes.sql` with justified
   indexes (e.g., trigram `CREATE EXTENSION IF NOT EXISTS pg_trgm` +
   `gin_trgm_ops` on contacts.full_name ONLY if name search is a real feature).
   Add the new table/index verification to `verifyWorkflow.js` if a table is added.
4. Report findings in `docs/speed-research-findings.md` — do not add speculative
   indexes "just in case".

=== TASK 5 — OPTIONAL: BINARY EXPORT FOR LARGE LISTS ===

Skip unless time permits. If implemented: add `GET /contacts/export.csv`
(streaming, `text/csv`) alongside existing xlsx export — cheaper for huge tenants.

=== CONSTRAINTS ===
- No new runtime deps except `compression`.
- No changes to whatsapp/pdf/campaigns business logic.
- All SQL stays parameterized; keep `client_id` scoping identical.
- Update `CHANGELOG.md` with a `0.3.0-perf` entry and `docs/task-tracker.csv` if applicable.

=== VERIFY ===
- `npm test` — all green (auth middleware change must not break the 11 tests;
  if a test asserts query counts, update it to reflect caching).
- `npm run build` (web) — green.
- `curl -sI -H "Accept-Encoding: br,gzip" http://localhost:4000/api/v1/health`
  shows `content-encoding` on JSON responses.
- Spot-check `/template-studio` and `/whatsapp` still work after dynamic import.
```

---

## PART 3 — EXPECTED OUTCOMES

| Task | Effort | Impact |
|---|---|---|
| Compression middleware | ~15 min | 60–80% smaller JSON payloads on all endpoints |
| Auth context cache | ~1–2 hrs | −4 DB queries per API call (the app's hottest path) |
| Dynamic imports | ~1 hr | Smaller initial JS for heavy pages; faster route transitions |
| Index audit | ~1 hr | Evidence-based; likely confirms current indexes are sufficient, adds trigram only if needed |
| CSV export | optional | Cheap escape hatch for 10k+ contact tenants |

**Measurement plan after implementation:**
- API: `EXPLAIN ANALYZE` before/after on auth path; count queries per request via morgan/pool logging.
- Web: `npm run build` → compare route first-load JS before/after; Lighthouse on `/`.
- DB: `pg_stat_statements` for slow-query tracking (optional extension).
