# AI Powered Social Hub — System Audit & Critical Architecture Review

**Date:** 2026-12-15
**Scope:** Full codebase review — file structure, API↔frontend integration, live PostgreSQL/DBeaver state, security, scalability, and feature completeness.
**Method:** Static analysis of all modules, middleware chain tracing, live `db:verify` + `npm test` runs, and endpoint-by-endpoint tenant-scoping audit.

---

## 1. Executive Summary

The platform is **functionally far ahead of its documentation**. All 8 planned phases are code-complete: authentication with device sessions, multi-tenant RBAC, dynamic fields, contacts + Excel import, a real Baileys WhatsApp integration (QR/pairing, encrypted sessions, auto-reconnect), message templates, campaigns, PDF template studio with interactive field mappings, batch PDF generation (including a Chromium HTML-overlay path for Gujarati/Hindi text), and ID-locked WhatsApp PDF delivery.

Verified state at time of review:

- PostgreSQL `ai_social_hub`: **52 tables** (51 app + `schema_migrations`), **60 `client_id`-first tenant indexes**, seed data present (1 super admin, 3 clients, 3 users, 31 permissions, 7 custom fields, 13 contacts, 1 release).
- Automated tests: **11/11 passing** (`npm test`).
- All frontend pages are wired to real APIs — no mock data.

**However**, the review found **1 confirmed broken endpoint**, **1 production-unsafe debug path**, **no rate limiting**, and a **major architectural gap**: all heavy work (campaign sends, bulk PDF generation, PDF delivery) runs synchronously inside HTTP requests even though Redis/BullMQ infrastructure was planned but never implemented.

---

## 2. How the Website and API Work Together

```
Next.js page (client component)
  → apiClient.js → fetch http://localhost:4000/api/v1/*
      • HTTP-only cookies: sh_access_token (15m), sh_refresh_token (7d)
      • Authorization: Bearer <in-memory token> as fallback
      • x-client-id header → Super Admin tenant switching only
      • GET responses cached 15s; automatic single-flight token refresh on 401
  → Express (helmet, CORS whitelist, 2mb JSON limit, morgan)
  → Middleware chain per route:
      authenticate        JWT verify + active user_devices row + user/client
                         still active + loads permissions & enabled modules
      requireTenant       tenantId taken ONLY from verified JWT/DB;
                         client users can never spoof it via body/headers
      requireModule       client_modules.is_enabled enforcement
      requirePermission   role_permissions + user_permission_overrides
      checkClientLimit    client_limits quota enforcement
  → Handler → parameterized SQL scoped by client_id
  → Consistent envelope: { success, message, data } / { success:false, error:{code,message,details} }
```

**Auth lifecycle:** `POST /auth/login` → bcrypt verify → `user_devices` session row → JWT pair (access 15m / refresh 7d, SHA-256 hash stored, rotated on every `/auth/refresh`) → cookies + JSON body. `AuthContext` restores via `/auth/me`, revokes via `/auth/logout` and `/auth/sessions/:id`.

**File flows:** `apiUpload` (multipart → multer memory storage) for Excel/PDF; `apiDownloadBlob` for generated PDFs, ZIP batches, exports — every download re-checks `client_id` before reading from `apps/api/storage/`.

---

## 3. Critic 1 — Security & Multi-Tenancy

### Strengths
- Tenant ID is never trusted from request body/query for client users; super-admin targeting requires an explicit `x-client-id` validated against `clients`.
- Every request re-validates the DB session → instant revocation on logout/deactivation.
- bcrypt password hashing; refresh tokens stored only as SHA-256 hashes and rotated.
- HTTP-only, `SameSite=Lax` cookies; `secure` flag in production.
- Parameterized queries throughout; zod validation on inputs; PostgreSQL errors masked (`23505`→409, etc.).
- WhatsApp session credentials encrypted AES-256-GCM before DB backup; auth keys stored per-tenant on disk (gitignored).
- DPDP opt-out enforced inside campaign and PDF-delivery recipient queries.
- Immutable `audit_logs` for logins, denials, WhatsApp connect/disconnect, campaign and PDF events.

### Problems

| # | Severity | Finding |
|---|----------|---------|
| S1 | **High** | **No rate limiting on any endpoint.** `/auth/login` is brute-forceable; `login_history` records attempts but nothing throttles them. No account lockout. `express-rate-limit` is not installed. |
| S2 | **High** | **`POST /whatsapp/:id/confirm-test` is not environment-guarded.** Any user with `whatsapp:edit` can mark an account "connected" in `test_adapter` mode; `sendText`/`sendDocument` then return fake `ok:true` results recorded as real `messages`/`document_delivery` rows — **fake deliveries counted as sent**, consuming daily caps. |
| S3 | Medium | ~10 UPDATE statements lack `client_id` in WHERE (campaign internals, `contacts` restore in Excel flows, `generated_documents.contact_id` backfill, `pdf_generation_jobs`, `whatsapp_accounts` status). Currently safe only because IDs come from tenant-scoped SELECTs earlier in the same request — fragile. |
| S4 | Medium | Refresh token returned in JSON body (not only the httpOnly cookie) → readable by injected JS. Kept in memory only, which limits exposure. |
| S5 | Low | `/health` and `/foundation/blueprint` are unauthenticated and disclose schema areas, table names, migration versions, and the font-test report. |
| S6 | Low | Password policy minimum is 6 characters; no common-password screening. |
| S7 | Low | Excel/CSV imports have no formula-injection sanitization for values later exported; multer buffers up to 25 MB per upload in memory. |
| S8 | Info | `requirePermission` grants `client_admin` every permission implicitly — `deny` overrides can never restrict an admin. Likely intended; undocumented. |

---

## 4. Critic 2 — Architecture & Scalability

### Strengths
- Clean modular-monolith layout; consistent middleware chain; transactions for multi-write operations; centralized error envelope; tenant-first composite indexes (60 verified).

### Problems

| # | Severity | Finding |
|---|----------|---------|
| A1 | **Critical** | **All heavy work runs synchronously inside HTTP requests.** Campaign send loops every recipient (120 ms delay each) in-request; bulk PDF generation renders + writes up to 5,000 PDFs in one request; PDF delivery sends inline. Large jobs will hit timeouts while the UI spins. Redis is deployed and `ioredis` installed, `sending_queue`/`background_jobs` tables exist, `queues/`/`workers/` directories are **empty** — BullMQ was designed but never implemented. Largest gap vs. `docs/architecture.md`. |
| A2 | High | N+1 queries in send loops: a `SELECT status FROM campaigns` per recipient plus a 3-statement transaction per sent message. |
| A3 | High | Race conditions: `messages_sent_today` is read-modify-write (daily cap can be exceeded under concurrency); `/campaigns/:id/send` has no row locking — concurrent calls can double-send pending recipients. |
| A4 | Medium | `authenticate` runs 4 DB queries per request (session, user+client, permissions CTE, modules) with no caching — every page action pays this tax. |
| A5 | Medium | Unbounded in-memory loads: Excel campaigns and PDF bulk fetch **all** tenant contacts into a Map (`WHERE client_id=$1`, no LIMIT); contacts bulk accepts 5,000 rows in one transaction. |
| A6 | Medium | ~10 tables are dead schema — never queried outside the health blueprint: `sending_queue`, `background_jobs`, `notifications`, `api_logs`, `whatsapp_webhooks`, `pdf_template_assets`, `client_form_configurations`, `import_mappings`, `subscriptions`, `system_settings`. |
| A7 | Low | `packages/shared` is underused — docs promise shared zod schemas, but only `auth.schema.js` lives there; all other schemas are inline per route file. |
| A8 | Low | Maintainability: `template-studio/page.jsx` is 3,115 lines; `admin.routes.js` 906; `whatsapp/page.jsx` 1,516. |
| A9 | Medium | **Zero git commits** — entire project untracked; no history or rollback safety. |

---

## 5. Critic 3 — Correctness & Completeness

### Confirmed broken

| # | Severity | Finding |
|---|----------|---------|
| C1 | **High** | **`GET /reports/delivery-logs` always returns 500.** It queries `delivery_activity_logs`, a table that does not exist in `001_initial_schema.sql` and is never written to. The Reports page calls this endpoint — that UI section is broken. |
| C2 | Medium | Campaign daily-cap exhaustion marks recipients `failed` instead of pausing the campaign — produces mass failure rows rather than a clean stop. |
| C3 | Medium | PDF-delivery retry daily-cap accounting uses a snapshot + local map instead of atomic DB increments — can drift from `messages_sent_today`. |
| C4 | Medium | Stale/contradictory docs: `task-tracker.csv` marks T007–T013 Pending though implemented; CHANGELOG stops at 0.2.0; README, health endpoint, and `verifyWorkflow.js` comments still say "Phase 1"/"51 tables"/"Day 1" (actual: 52 tables). |
| C5 | Medium | Test coverage covers only Phase-1 concerns (11 tests). Nothing exercises campaigns, the PDF pipeline, the WhatsApp adapter, or the reports endpoints — which is how C1 survived. |

### Feature status vs. plan

| Phase | Planned | Actual |
|-------|---------|--------|
| 1 Setup/DB/Auth | Done | Done & verified |
| 2 Client mgmt + dynamic fields | Pending in tracker | Implemented (admin routes, `/super-admin`, `/dynamic-fields`, `/users`) |
| 3 Contacts + Excel | Pending | Implemented (CRUD, groups, import validate/commit, opt-out, export) |
| 4 WhatsApp + campaigns | Pending | Implemented — real Baileys, QR/pairing, templates, campaigns w/ pause/resume/retry/cancel |
| 5 PDF template studio | Pending | Implemented — upload, versions, presets, click/drag mappings, 3,115-line canvas UI |
| 6 PDF generation | Pending | Implemented — pdf-lib + Indic HTML overlay, bulk jobs, preview, ZIP export |
| 7 PDF delivery | Pending | Implemented — ID-locked `document_delivery`, retry, report |
| 8 Reports/handover | Pending | Partial — overview works; delivery-logs broken (C1); no load/isolation test suite yet |

---

## 6. Recommended Priority Order

1. **Fix or remove `/reports/delivery-logs`** (C1) — visible broken feature.
2. **Guard `confirm-test` / fake-send path** behind `NODE_ENV !== 'production'` (S2).
3. **Move campaign send, bulk PDF generation, and PDF delivery to BullMQ workers** (A1) — the designed architecture; Redis already deployed.
4. **Add rate limiting** on `/auth/*` and upload endpoints (S1).
5. **Commit all work to git**; update task tracker, CHANGELOG, README, health strings (A9, C4).
6. **Add `client_id` to remaining bare-`id` UPDATEs**; add integration tests for campaigns/PDF/WhatsApp/reports modules (S3, C5).
7. Atomic counters / row-claiming for campaign sends and daily caps (A3); cache the auth-context queries (A4).

---

*Prepared from live codebase inspection — no files were modified during this audit.*
