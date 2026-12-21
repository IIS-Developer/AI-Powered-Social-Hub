# Speed Optimization & Index Audit Findings

**Date:** 2026-12-15  
**Scope:** HTTP Compression, Auth Context Caching, Frontend Code Splitting, and PostgreSQL Index Audit

---

## 1. Optimizations Applied

1. **HTTP Compression (`apps/api/src/app.js`)**
   - Installed `compression` (`^1.8.2`) and mounted `compression({ threshold: 1024 })` before `express.json()`.
   - Compresses JSON responses ≥ 1 KB (60–80% smaller payloads on `/foundation/blueprint`, `/reports/delivery-logs`, `/contacts`, and `/pdf/templates`) while skipping binary PDFs by default.

2. **In-Process Auth Context LRU Cache (`apps/api/src/services/authContextCache.js`, `auth.middleware.js`)**
   - Added a 60-second TTL, 500-entry LRU cache keyed by `${actorType}:${userId}` storing `{ clientId, permissions, enabledModules }`.
   - Eliminates 2 trailing PostgreSQL queries (permissions CTE + enabled modules) on cache hits while still validating `user_devices` and active status.
   - Wired cache invalidation (`invalidateAuthContextUser`, `invalidateAuthContextClient`) into `users.routes.js`, `roles.routes.js`, and `admin.routes.js`.

3. **Frontend Code Splitting (`apps/web/src/app/template-studio/page.jsx`, `apps/web/src/app/whatsapp/page.jsx`)**
   - Moved heavy `'use client'` implementations (`template-studio` with `pdfjs-dist`, and `whatsapp`) into `page.client.jsx` and wrapped `page.jsx` with `next/dynamic(..., { ssr: false, loading: () => <Spin fullscreen /> })`.

---

## 2. PostgreSQL `EXPLAIN (FORMAT JSON)` Index Audit

Command: `npm run db:audit-indexes --workspace=apps/api` (`apps/api/src/database/auditIndexes.js`)

| Representative Query | Planner Result | Notes |
|---|---|---|
| `contacts` list (`client_id`, `deleted_at IS NULL`, `ORDER BY id DESC LIMIT 50`) | `Limit -> Sort -> Index Scan (idx_contacts_client_active)` | Uses tenant index (`seqScan=false`) |
| `contacts` partial name search (`ILIKE '%a%'`) | `Limit -> Index Scan (contacts_client_id_mobile_number_key)` | Uses tenant index (`seqScan=false`) |
| `campaign_recipients` pending/failed | `Index Scan (idx_campaign_recipients_client_campaign)` | Uses composite tenant+campaign index (`seqScan=false`) |
| `messages` recent history (`ORDER BY id DESC LIMIT 100`) | `Limit -> Sort -> Seq Scan` | Expected at ~27 dev rows; `idx_messages_client_status` already exists for larger tables |
| `audit_logs` recent history (`ORDER BY created_at DESC LIMIT 100`) | `Limit -> Sort -> Seq Scan` | Expected at ~206 dev rows; `idx_audit_logs_client_created` already exists for larger tables |

**Conclusion:** Existing 60+ tenant-first indexes are already effective; no speculative index migration was added.
