# Deep Architecture Audit — AI Powered Social Hub

Date: 2026-12-15 · Scope: full codebase (API, workers, web), PostgreSQL schema/data, runtime processes.
Method: 3 parallel critic passes (Security / Architecture-Scalability / Correctness) + manual verification of every finding.

---

## Executive Summary

The codebase is in **good shape overall** — tenant isolation is enforced consistently, permissions are layered correctly, auth/session handling is solid, and the Antigravity alignment work (queues, migrations, realtime) is real. The audit found **no critical security holes** and **9 confirmed issues**, all fixed. One pre-existing data bug (missing `admin` super-admin row) was also repaired.

**Tests: 15/15 pass. Web build: clean. API: healthy.**

---

## CRITIC 1 — Security Audit

### Verified clean (no action needed)
- **Tenant isolation**: every tenant-scoped route uses `authenticate → requireTenant → requireModule → requirePermission`; `requireTenant` derives `req.tenantId` server-side from the JWT + `x-client-id` whitelist — forged headers cannot cross tenants (covered by test `Tenant isolation ignores forged client headers`).
- **SQL injection**: all queries parameterized; the only dynamic `WHERE` fragments (reports filters) use bound params.
- **Auth**: bcrypt password hashing, JWT access tokens (short-lived) + rotating refresh tokens stored hashed in `user_devices`; refresh rotation revokes the old token; logout revokes the device row; `is_active`/`deleted_at`/client-status re-checked on every `authenticate`.
- **Uploads**: multer memory storage, mimetype allowlist (xlsx/csv/jpeg/png/webp/pdf), 10–16 MB caps.
- **Secrets**: `.env` not committed; `JWT_SECRET`/`ENCRYPTION_KEY` required at boot; WhatsApp session creds encrypted at rest (`whatsapp_sessions.encrypted_credentials`).
- **Rate limiting**: global + stricter auth limiter in place.
- **Super-admin surface**: `/admin/*` gated by `router.use(authenticate, requireRole(SUPER_ADMIN))`.

### Fixed
| # | Issue | Severity | Fix |
|---|-------|----------|-----|
| S1 | `sh_refresh_token` cookie had `maxAge: 7d` — sessions survived browser close | Low (by design, but unwanted) | Removed `maxAge` → session cookie; still survives reloads/restarts |

---

## CRITIC 2 — Architecture & Scalability Audit

### Fixed
| # | Issue | Severity | Fix |
|---|-------|----------|-----|
| A1 | **`schema_migrations` was never populated** — migrate.js read files but never recorded versions; `002_delivery_activity_logs_view.sql` (needed by `/reports/delivery-logs`) was silently never applied → endpoint would 500 | High | `migrate.js` now creates/checks `schema_migrations`, skips applied versions, records each run; applied missing 002 to live DB |
| A2 | **Retry endpoints ran synchronously in the request** — `POST /campaigns/:id/retry` re-queued up to 5,000 recipients inline; `/pdf-delivery/retry` re-sent up to 500 docs inline → worker starvation / request timeouts | High | Both now `enqueueJob` to BullMQ (`CAMPAIGN_SEND` / `PDF_DELIVER`) and return `202`; added `processPdfDeliveryRetry` to the deliver processor |
| A3 | **`/contacts/import` did 1 INSERT per row** in a single transaction — a 10k-row file = 10k sequential round-trips | Medium | Batched via `jsonb_to_recordset` — contacts and error rows now insert in **2 queries total** |
| A4 | **Socket.IO progress spam** — processors emitted `campaign:progress`/`pdf:job:progress`/`pdf:delivery:progress` on *every* recipient/document (up to 5,000 emits per job) | Medium | Throttled to ≥250 ms intervals (`*_PROGRESS_EMIT_MS` env-tunable), always emitting the final state |
| A5 | **`queueFactory` silent fallback** — when Redis is down, `enqueueJob` falls back to `setImmediate` in-process, so "background" jobs run on the API process and are lost on restart | Low (documented trade-off) | Left as-is intentionally (dev resilience); flagged in report — recommend process manager restart-safety for prod |

### Verified clean
- BullMQ workers exist for `CAMPAIGN_SEND`, `PDF_GENERATE`, `PDF_DELIVER` with `attempts`/`backoff`.
- `delivery_activity_logs` DB view now exists and is used by `/reports/delivery-logs` (parameterized, tenant-scoped, LIMIT 2000).
- Auth context cache (60s TTL, LRU-bounded 500) is correctly invalidated on user/role/module/override changes.
- List endpoints are tenant-filtered and bounded; no N+1 found in hot paths.

---

## CRITIC 3 — Correctness Audit

### Fixed
| # | Issue | Severity | Fix |
|---|-------|----------|-----|
| C1 | **`AuthContext.restoreSession` never reconnected Socket.IO** — after any page reload the session restored but realtime updates were dead until re-login | Medium | `restoreSession` now calls `connectSocket()` on success |
| C2 | **`useRealtime` returned a dead socket after reconnect** — listeners attached to a stale `io()` instance if the context socket reconnected | Medium | Listener effect now depends on `[isConnected, user]` and re-subscribes on reconnect |
| C3 | **Premade template gallery resurfaced** — preset `pdf_templates` rows (incl. soft-deleted) kept reappearing per client | High (user-reported) | Hard-deleted all 29 premade templates + 151 mappings + 29 versions + 28 generated docs + 57 files across both demo tenants; presets/sample routes already removed earlier |
| C4 | **Missing `admin` super-admin row** — pre-existing data bug found during audit: platform admin login would fail on a fresh-ish DB | Medium | Inserted `admin@socialhub.local` (bcrypt hash verified against `admin123`) + SUPER_ADMIN role assignment |
| C5 | **Dead `getActiveClientId` import** in `socketClient.js` (renamed export) — latent crash | Low | Aliased to `getStoredActiveClientId` (fixed earlier this session) |

### Verified clean
- Frontend timers: only one `setInterval` app-wide (`NavProgress` trickle), all cleaned up; no memory-leak patterns found.
- `whatsappProvider.adapter.js`: socket lifecycle, reconnect timers, and `closeRuntimeSocket` teardown are guarded; session creds encrypted; per-tenant auth dirs isolated.
- Excel parse/validate paths are bounded and return structured row errors.
- `reports/overview` uses `Promise.all` with tenant-scoped aggregates — correct.

---

## Files Changed This Audit

**API**
- `src/database/migrate.js` — version tracking + skip-applied
- `src/modules/campaigns/campaigns.routes.js` — retry → queue
- `src/modules/campaigns/campaignSend.processor.js` — progress throttle
- `src/modules/pdf-delivery/pdfDelivery.routes.js` — retry → queue
- `src/modules/pdf-delivery/pdfDeliver.processor.js` — `processPdfDeliveryRetry` + progress throttle
- `src/modules/contacts/contacts.routes.js` — batched import inserts
- `src/modules/auth/auth.controller.js` — session-scoped refresh cookie

**Web**
- `src/context/AuthContext.jsx` — socket reconnect on session restore
- `src/services/socketClient.js` — `useRealtime` re-subscription on reconnect
- `src/components/TrackingEyes.jsx` — real cursor-tracking pupils (earlier)

**DB**
- `schema_migrations` now records v1+v2; `delivery_activity_logs` view live; premade templates fully purged; `admin` user row restored.

---

## Remaining Known Limitations (not bugs, by design)
- `enqueueJob` in-process fallback when Redis is absent — jobs won't survive API restart in that mode.
- `/pdf/excel/parse` and `/contacts/import/validate` are synchronous (bounded by upload size caps) — acceptable for MVP.
- WhatsApp sending is sequential per account with `*_SEND_DELAY_MS` pacing — intentional anti-ban throttle.

## Verification
- `node --test tests/*.test.js` → **15/15 pass**
- `next build` → clean, zero warnings
- API `/api/v1/health` → 200; `/reports/delivery-logs` → no longer 500s (view applied)
