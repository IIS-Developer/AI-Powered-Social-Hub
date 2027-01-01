# Changelog

All notable changes to **AI Powered Social Hub** will be documented in this file.
Versioning follows [Semantic Versioning](https://semver.org/) (`MAJOR.MINOR.PATCH`).

## [1.6.0-reset-otp-no-timer] - 2027-01-01

### Added & Changed
- **One-Time Reset Link + 6-Digit OTP Verification (`014_reset_otp_no_timer.sql`)**:
  - Removed the 15-minute reset link timer (`password_reset_tokens.expires_at` nullable; `RESET_LINK_MAX_AGE_DAYS=0` default). Links stay valid until used, superseded by a newer link or password change, or locked after 10 failed OTP attempts (`LINK_MAX_FAILED_OTP_ATTEMPTS`).
  - Added `password_reset_otps` table, HMAC-hashed 6-digit OTPs (`OTP_TTL_SECONDS=300`, `OTP_MAX_ATTEMPTS=5`, `OTP_RESEND_COOLDOWN_SECONDS=60`, `OTP_HOURLY_LIMIT_PER_LINK=5`), and endpoints `POST /api/v1/auth/reset-password/validate`, `/request-otp`, and `/confirm`. Legacy `POST /api/v1/auth/reset-password` returns `400 OTP_REQUIRED` when `RESET_OTP_REQUIRED=true`.
  - Added `apps/api/src/modules/email/email.service.js` supporting `EMAIL_DRIVER=gmail_api | smtp | none` (HTTPS Gmail API with OAuth token caching & UTF-8 RFC 822 encoding) and `.env.example`.
  - Updated `/reset-password` UI state machine (`checking` → `blocked` / `ready` → `otp` → `success`) with `#token=` URL fragment support, URL bar stripping, channel fallback, and full `audit_logs` coverage (`PASSWORD_CHANGED`, `RESET_LINK_*`, `RESET_OTP_*`).

## [1.5.0-global-usernames] - 2027-01-01

### Added & Changed
- **Global Usernames & Hardened Forgot Password (`013_client_users_username.sql`)**:
  - Added `RESERVED_USERNAMES`, `normalizeUsername()`, `validateUsernameFormat()`, `usernameSchema`, and `suggestUsernameFromEmail()` in `packages/shared/src/validation/auth.schema.js` (keeping `loginSchema` byte-for-byte unchanged).
  - Added `013_client_users_username.sql` (`username VARCHAR(30) NOT NULL`, advisory-locked deterministic backfill, `chk_client_users_username_format`, and global `idx_client_users_username_unique ON client_users (LOWER(username))`), plus guarded `ensureUsernameSchema()` and `verifyWorkflow.js` / `001_seed_foundation.sql` updates.
  - Added global `username` support to `POST /api/v1/users`, `PUT /api/v1/users/:id` (admin/super_admin only, audited `oldUsername`/`newUsername`), `POST /api/v1/admin/clients`, `POST /api/v1/admin/clients/:id/assign-admin`, `GET /api/v1/users/check-username`, and additive `username` / `admin_username` fields in `GET /users`, `GET /admin/clients`, `GET /auth/me`, `POST /auth/login`, and Welcome Kit.
  - Hardened `POST /api/v1/auth/forgot-password` to accept strict `{ email, username, clientCode? }` (rejecting `mobile`/`phone` with 400), look up `user.mobile` from PostgreSQL, enforce per-user (`user_id`) cooldown + IP rate limiting, and return a neutral anti-enumeration response.
  - Updated `AuthLoginCard.jsx` Forgot Password modal (Email + Username), `users/page.jsx`, `super-admin/page.jsx`, `errorMessages.js`, OpenAPI spec (`openapi.generated.json`), `docs/username-rollout.md`, and added `usernameValidation.test.js`, `usernameMigration.test.js`, and `usernameApi.test.js`.

## [1.4.0-forgot-password-and-sidebar-access] - 2027-01-01

### Added & Changed
- **WhatsApp Forgot Password & Reset Password (`011_password_reset_tokens.sql`, `012_pending_password_reset_delivery.sql`)**:
  - Added `POST /api/v1/auth/forgot-password` and `POST /api/v1/auth/reset-password` (`passwordReset.routes.js`, `passwordReset.service.js`), requiring matching **Registered Email + 10-digit WhatsApp Number** (`normalizeIndianMobile`) for `client_admin` and `client_staff` (Super Admin excluded), 2-minute cooldown, and 15-minute single-use hashed tokens.
  - Sends reset links via the client organization's own connected WhatsApp account; if offline/disconnected, queues `pending_delivery = TRUE` and auto-flushes via `flushPendingPasswordResetsForClient()` when the client admin scans their QR code (discarding expired links).
  - Clears `sh_client_access_token` / `sh_client_refresh_token` cookies and `sh_session_hint` on reset so **Continue to Sign In** never auto-logs into another tab's session.
  - Added `/reset-password` page, **Forgot password?** modal in `AuthLoginCard.jsx` (`/login` & `/shop/[slug]`), required 10-digit `mobile` on `client_users` (`users.routes.js`, `users/page.jsx`), `Space.Compact` in `PhoneNumberInput.jsx`, and `apps/api/tests/passwordReset.test.js`.
- **Super Admin Sidebar Access Editor (`010_sidebar_settings.sql`)**:
  - Added `SIDEBAR_KEYS` & `resolveSidebarConfig()` (`packages/shared/src/constants/sidebar.js`), `platform_sidebar_settings` + `clients.sidebar_config`, `/api/v1/admin/sidebar-settings` (`GET`/`PUT`/`POST /reset`), `SidebarAccessEditor.jsx` in `/settings`, `/auth/me` propagation (`Cache-Control: no-store`), `AppShell.jsx` + `permissions.js` enforcement, and `apps/api/tests/sidebarSettings.test.js`.
- **Session Replacement & UI Polish**:
  - Added `user:${actorType}:${userId}` socket room + `session:replaced` event and throttled `/auth/me` focus/20s heartbeat in `AuthContext.jsx` (using `socketClient.subscribe`).
  - Added `setItems` to `useServerTable.js` for live Contacts Opt-Out toggling, removed `WhatsApp: Unchecked` column/filter from `contacts/page.jsx`, aligned `users/page.jsx` with a dedicated **Role** column, added `forceRender` to `SendVerifyModal.jsx` and `AuthLoginCard.jsx`, and removed the hamburger menu button beside **Start Free Trial** in `LandingInteractive.jsx`.

## [1.3.0-unified-status-tags] - 2026-12-31

### Changed
- **Unified Status & Label Design System (`fix/unified-status-tags`)**:
  - Defined six WCAG AA (>= 4.5:1) semantic label token sets (`--sh-tag-success-*`, `--sh-tag-info-*`, `--sh-tag-warning-*`, `--sh-tag-danger-*`, `--sh-tag-neutral-*`, `--sh-tag-accent-*`) and single shadow token `--sh-tag-shadow` in `apps/web/src/app/globals.css`.
  - Replaced `apps/web/src/lib/statusColors.js` with `getStatusTone()`, `formatStatusLabel()`, `STATUS_TONES`, and `STATUS_TONE_PALETTE` (with backwards-compatible exports for `deliveryStatusColor`, `activeStatusColor`, `campaignStatusColor`).
  - Extended `StatusTag` (`status`/`value`, `tone`, `size`, `dot`, `icon`, `formatter`, ref forwarding, ellipsis + `title` tooltip) and delegated `StatusDot` to `<StatusTag dot />`.
  - Migrated all pages and components (`contacts`, `campaigns`, `dashboard`, `reports`, `users`, `super-admin`, `template-studio`, `settings`, `whatsapp`, `database-design`, `dev/components`, `AppShell`, `AdminErrorLogsTab`, `AdminDataBackupTab`, `SidebarAccessEditor`, `LandingPageEditor`, `SocketStatusChip`, `LandingInteractive`, `page.jsx`), removed `.neu-badge*` and `.ant-tag` overrides, added `Badge` to ESLint `no-restricted-imports`, and added `apps/api/tests/statusTags.test.js` + `docs/status-style-audit.md`.

## [1.2.0-ui-overhaul-and-data-tools] - 2026-12-28

### Added & Changed
- **Country Dial-Code Selector (`PhoneNumberInput`)**: Default `+91 IN` with 35 searchable country codes and accurate national digit validation across Contacts (add/edit/bulk), Team Users (add/edit), and Super Admin Clients (create/edit).
- **UI Overhaul & Shared Component Library (Phases 1–3)**: Added density tokens (`ThemeDensityContext`, default compact), single-source `lib/navigation.js`, `apps/web/src/components/shared/` (`layout`, `data`, `forms`, `feedback`, `settings`), `/dev/components`, viewport-fit `100dvh` shell with navbar page titles, `ResizeObserver` auto-height `AppTable`, and migrated all pages with `no-restricted-imports` enforced as `error`.
- **Overview Charts (Phase 4)**: Zero-dependency SVG charts (`LineChart`, `BarChart`, `DonutChart`, `Sparkline`, `ProgressRing`) lazy-loaded on `/dashboard`, backed by `GET /api/v1/reports/charts` and `GET /api/v1/admin/charts` (Asia/Kolkata grouping, 60s cache, role/module scoping).
- **WebP Image Compression (Phase 5)**: Incoming Cloudinary WebP conversion (`IMAGE_WEBP_ENABLED`, `IMAGE_WEBP_QUALITY`, `IMAGE_MAX_DIMENSION`) with magic-byte detection, bypass for PDF/SVG/animated GIF, fallback on transform error, and `scripts/backfill-webp.mjs`.
- **Encrypted Logical DB Backup & Restore (Phase 6)**: Migration `009_db_backup_jobs.sql`, Super Admin **Data & Backup** tab, AES-256-GCM `.shbak` export with keyset pagination, and two-step validated restore (`BACKUP_RESTORE_ENABLED=false` default) with mandatory safety backup and maintenance mode (`503 MAINTENANCE`).

## [1.1.0-step-up-verification] - 2026-12-28

### Added
- **Step-Up Authentication (Send Verification)**: Added `REQUIRE_SEND_VERIFICATION` (default `false`) and optional `SEND_VERIFY_SECRET` env vars, migration `008_send_verification_tokens.sql` (`send_verification_tokens` table + `audit_logs` `SEND_VERIFY_FAILED` partial index), `POST /api/v1/auth/verify-send-credentials` (5-attempt / 15-min lockout with `429 Retry-After`, `403 INVALID_CREDENTIALS`, embedded vs worker-RPC WhatsApp connection check, single-use 120s JWT bound to user, session, tenant, purpose, target, and WhatsApp sender), and `assertSendVerified` enforcement on user-triggered campaign & PDF delivery send/retry/resume/schedule endpoints.
- **Frontend Send Verification UX**: Added `SendVerifyModal.jsx` (flat Ant Design v5 modal, Render cold-start hint & manual retry, `Retry-After` countdown, zero layout shift) and `useSendVerification.js`, wired into `/campaigns` and `/template-studio`, reading `requireSendVerification` live from `GET /api/v1/auth/me`.

## [1.0.0] - 2026-12-21 (v1.0.0 Handover Release)

### Added & Hardened
- **WhatsApp Socket Bridge & Campaign Reliability**: Added internal loopback `/internal/whatsapp/*` bridge so BullMQ workers proxy live Baileys socket calls to `server.js`; fixed `campaign_recipients` claim status (`processing`), pre-loop disconnect pause, JID `onWhatsApp()` empty-array handling, required `sent.key.id` verification, and per-recipient `failure_reason` in `/campaigns/:id/report`.
- **Custom PDF Filenames & Inline Rename**: Added `filenamePattern` resolution, strict sanitization, and `PATCH /api/v1/pdf/documents/:id/rename` in `pdf-generation`, plus live filename preview and inline row renaming in Template Studio.
- **UI & Error Handling Polish**: Fixed `/whatsapp/messages` SQL bind parameters and `buildOrderBy` tie-breakers, added `no-undef: 'error'` in `apps/web/eslint.config.mjs`, fixed missing `notify*` / `res` / `handleGenerateBulk` references, restored Ant Design `#ef4444` error borders & disabled button styles, and set up the `docs/` Obsidian knowledge vault.

## [0.10.0-frontend-error-connectivity] - 2026-12-21 (PR 2B: Frontend Connectivity & Wiring)

### Added
- **Connectivity & Socket Status UI**: Added `components/NetworkStatusBar.jsx` (offline detection, `/health` backoff probing, stale-data indicator, and `sh:network-recovered` refresh) mounted in `app/layout.jsx`, and `components/SocketStatusChip.jsx` (backed by `subscribeSocketStatus` in `services/socketClient.js`) mounted in `AppShell.jsx`.
- **Resilience Hooks & Double-Submit Locks**: Added `hooks/useRetryAfterCountdown.js` (wired into `AuthLoginCard.jsx` and `contacts/page.jsx`) and `hooks/useBeforeUnload.js` (wired into `contacts/page.jsx`, `campaigns/page.client.jsx`, `template-studio/page.client.jsx`); added synchronous `useRef` locks and `newIdempotencyKey()` on send/generate/deliver/import actions.
- **WhatsApp, Jobs, Campaign & Quota UI**: Added `qr_expired` / `needs_reconnect` labels and `Delivery not confirmed` tooltip in `whatsapp/page.client.jsx`, unresolved-placeholder warnings in `campaigns/page.client.jsx`, `FILE_NOT_AVAILABLE` `[Regenerate]` and partial/failed job summaries in `template-studio/page.client.jsx`, and 80% quota warnings in `dashboard/page.jsx`.
- **Dev Error Lab & Test Matrix**: Added dev-only `app/dev/error-lab/page.jsx` (Super Admin + non-production only) and `docs/error-handling-test-results.md`.

## [0.9.0-frontend-error-core] - 2026-12-21 (PR 2A: Frontend Core Error Handling)

### Added
- **Centralized Error Map & Notifications**: Added `apps/web/src/lib/errorMessages.js` mapping all backend `AppError` codes and HTTP status fallbacks (`400`–`504`, `OFFLINE`, `TIMEOUT`) to safe user-facing `{ title, message, actionType, recoveryLabel }`; extended `apps/web/src/lib/notify.js` with `notifyApiError` (with `Ref: <requestId>` on 5xx, `Retry-After` text, and `Connect WhatsApp` action) and `applyFieldErrors`.
- **Hardened `apiClient.js`**: Added `clearGetCache`, tiered `AbortController` timeouts (`15s` JSON / `60s` upload / `120s` download), signal-safe inflight GET dedupe, GET-only retries (`1s`, `2s`, `4s` on network/`502`/`503`/`504`), safe JSON/HTML parsing, `requestId` & `Retry-After` metadata extraction, 10-minute tenant+user+URL stale-while-error fallback, `newIdempotencyKey()`, fire-and-forget `reportClientError` (`POST /client-errors`), and auth-safe refresh/restore (no session wipe on network/5xx).
- **Crash Containment & Global Listeners**: Added `app/error.jsx`, `app/global-error.jsx`, `app/not-found.jsx`, `components/shared/SectionErrorBoundary.jsx` (wrapping Dashboard, Template Studio PDF canvas, WhatsApp, Reports, and Campaigns), and `components/GlobalErrorListeners.jsx` (with guarded single-reload chunk-error recovery).
- **Raw Error Sweep & Optimistic Concurrency**: Replaced raw `err.message` displays across all pages/components with `notifyApiError` / `resolveErrorInfo` / `applyFieldErrors`; added `expectedUpdatedAt` + `STALE_RECORD` reload action on Contacts, Message Templates, and Template Studio mappings; enabled `no-empty: 'error'` in `eslint.config.mjs`.

## [0.8.0-backend-error-handling] - 2026-12-21 (PR 1: Backend Error Handling & Resilience)

### Added
- **Request Correlation & CORS Hardening**: Added `requestIdMiddleware` (`X-Request-Id` validation/generation) before `morgan`, included `requestId` on every `sendError` envelope and 5xx server log, exposed `X-Request-Id`, `Retry-After`, and `Idempotent-Replay` in `cors()`, mapped rejected origins to `403 CORS_FORBIDDEN`, and added JSON `404 NOT_FOUND` for unknown `/api/*` routes.
- **PostgreSQL Pool & Deadlock Retry**: Configured `PG_STATEMENT_TIMEOUT_MS` (default 30s), structured `pool.on('error')` logging, and `withTransaction` automatic retry (up to 3 attempts with jittered backoff) on `40P01`/`40001`.
- **Extended Global Error Handler**: Added safe mappings for `INVALID_JSON`, `PAYLOAD_TOO_LARGE` (JSON & Multer), `INVALID_UPLOAD`, `INVALID_INPUT`, `RECORD_IN_USE`, `MISSING_REQUIRED_FIELD`, `TRANSACTION_CONFLICT`, `QUERY_TIMEOUT`, `DATABASE_UNAVAILABLE`, `INVALID_FILE_FORMAT`, numeric `Retry-After` headers on `429`/`503`, and non-leaking `500 INTERNAL_ERROR`.
- **Idempotency Middleware**: Added Redis-backed `idempotency({ ttl: 86400 })` on `POST /campaigns/:id/send`, `/pdf/generate/bulk`, `/pdf/delivery/send`, and `/contacts/import` with `409 REQUEST_IN_PROGRESS`, `Idempotent-Replay: true`, and fail-open Redis fallback.
- **Optimistic Concurrency**: Added opt-in `expectedUpdatedAt` (`409 STALE_RECORD`) on `PUT /contacts/:id`, `/users/:id`, `/roles/:id/permissions`, `/pdf/templates/:id/mappings`, and `/message-templates/:id`.
- **In-House Client Error Reporting**: Added migration `005_error_handling_hardening.sql` (`client_error_logs`, `campaigns.failure_reason`, `pdf_generation_jobs.failure_reason`, expanded `whatsapp_accounts.status` check), `POST /api/v1/client-errors` (4KB cap, 20/min limiter, sanitization, 60s dedupe), and `GET /api/v1/admin/error-logs`.
- **WhatsApp, Queue, Socket & Shutdown Resilience**: Standardized WhatsApp adapter error codes (`WHATSAPP_NOT_CONNECTED`, `WHATSAPP_SESSION_LOGGED_OUT`, `NOT_ON_WHATSAPP`, `WHATSAPP_NEEDS_RECONNECT`, `WHATSAPP_SEND_FAILED`), QR expiry (`qr_expired`), stream-515 backoff, receipt-only `delivered`/`read` updates, `QUEUE_UNAVAILABLE` in production when Redis is down, `FILE_NOT_AVAILABLE` on `ENOENT` downloads, `{ limitKey, limit, used }` limit details, atomic `pdfDeliver` retry cap increment, campaign pause-on-disconnect with pending recipients preserved, Socket.IO safe handshake codes, `unhandledRejection`/`uncaughtException` shutdown handlers, and dev-only `/api/v1/dev/simulate/:type`.

### Tests
- Added `apps/api/tests/errorHandling.test.js` covering requestId, CORS, error mappings, idempotency, optimistic concurrency, client-errors, `ENOENT` downloads, campaign pause/per-item failures, and dev simulator 404 in production.

## [0.7.0-rbac-hardening] - 2026-12-15 (Client Admin & Staff RBAC Hardening)

### Security
- **Privilege-escalation guards** in `users.routes.js`: `client_staff` can no longer create/promote `client_admin` users, modify an admin target, edit their own permissions, or grant permissions they don't hold (`403 FORBIDDEN_ESCALATION`); blocked attempts are audit-logged.
- **Self-lockout & last-admin guards**: self-deactivation, self-downgrade, and removing the final active `client_admin` are rejected (`400 SELF_LOCKOUT_PREVENTED` / `LAST_ADMIN_REQUIRED`); `userType` changes sync `user_roles` to the matching role.
- **Unified RBAC resolution**: `loadUserPermissions` now computes `effective = (role_permissions ∪ allow) − deny` for staff, returning `{permissions, allowed, denied, overrides, rolePermissions}`; `GET /users/:id/permissions` exposes `rolePermissions`/`effectivePermissions`.
- **Route guard fix**: `POST /pdf/excel/sample` now requires `pdf_generation:view`; full route audit confirms zero tenant-scoped routes lack `requirePermission`.

### Frontend
- Permission-gated action buttons across `/contacts`, `/dynamic-fields`, `/whatsapp`, `/template-studio`, `/pdf-delivery`, `/users`; `<ModuleDisabledState>` added to `/dynamic-fields`, `/whatsapp`, `/template-studio`, `/pdf-delivery`, `/users`, `/reports`.
- Team permissions modal now shows role-inherited permissions (`Inherit (role ✓)`) alongside Allow/Deny overrides.

### Tests
- Added `apps/api/tests/rbac-hardening.test.js` covering the unified resolver, `requirePermission` allow/deny/401 paths, and cache-invalidation exports.

## [0.6.0-assignment-alignment] - 2026-12-15 (Assignment Spec Alignment: Hierarchy, Socket.IO & BullMQ)

### Removed
- **Premade / Starter PDF Templates**: Removed `starterPresets.js`, `GET /pdf/templates/presets`, `POST /pdf/templates/sample`, and the frontend preset gallery/fallbacks so Template Studio strictly uses client-uploaded PDFs per Module 9 of the assignment spec.

### Added
- **Super Admin Team & Permissions Authority**: Added **Team & Permissions** tab in `/super-admin` allowing Super Admin to select any client workspace, manage per-user permission overrides (`allow`/`deny`/`inherit`), and edit role permissions; added `apps/api/tests/permissions.test.js` verifying role hierarchy and tenant isolation.
- **Socket.IO Real-Time Updates**: Added `apps/api/src/config/socket.js` (attached to HTTP server in `server.js` with JWT/cookie handshake auth and tenant rooms `client:<id>`) and `apps/web/src/services/socketClient.js` wired into `AuthContext`, `/whatsapp`, `/template-studio`, and `/pdf-delivery` for live `whatsapp:status`, `campaign:progress`, `pdf:job:progress`, and `pdf:delivery:progress` updates.
- **BullMQ Background Queues & Workers**: Added `apps/api/src/queues/queueFactory.js`, `apps/api/src/workers/index.js` (`npm run worker`), and decoupled processors (`campaignSend.processor.js`, `pdfGenerate.processor.js`, `pdfDeliver.processor.js`) so `POST /campaigns/:id/send`, `POST /campaigns/:id/resume`, `POST /pdf/generate/bulk`, and `POST /pdf/delivery/send` enqueue jobs and return `202` immediately (with graceful async fallback if Redis is offline locally).

## [0.5.0-template-presets] - 2026-12-15 (Expanded Vector Preset Library & Studio Parity)

### Added
- **27 Detailed Vector PDF Presets** (`apps/api/src/modules/pdf-templates/starterPresets.js`) across 9 categories (`Wedding`, `Birthday`, `Anniversary`, `Events`, `Corporate`, `Business`, `School`, `Civic`, `Festival`), rendered via `pdf-lib` with double hairline frames, corner ornaments, diamond divider rules, monogram medallions, and multi-page schedule frames.
- **Generic Placeholder System** (`genericSample(fieldKey)`): Replaced all hardcoded person/business/venue names in preset defaults with reusable placeholders (`Bride & Groom Names`, `Venue Name & Address`, `Dear Guest`, `DD Mon YYYY · Time`, `Host Family / Organization Name`).
- **Live Preset Gallery Loading** (`apps/web/src/app/template-studio/page.client.jsx`): Replaced duplicated `CARD_PRESETS` metadata with `GET /pdf/templates/presets` + dynamic category derivation and per-card `Loading...` state (`creatingPresetKind`) while preserving full studio mapping editability parity.

## [0.4.0-ui-polish] - 2026-12-15 (Neumorphic UI Polish & Readability Pass)
### Added
- UI & readability audit punch list in `docs/ui-audit.md`.
- Semantic color/spacing tokens (`--neu-success`, `--neu-warning`, `--neu-info`, `--neu-danger`, `--neu-focus-ring`, `--space-1..6`, `--neu-radius-pill`), `.neu-well`, `.neu-eyebrow`, `.neu-badge--info|muted`, `.neu-fade-up`, and `.neu-float` in `globals.css`.
- Unread release bell dot (`Badge`), circular user avatar chip, and smooth sider width transition in `AppShell.jsx`.
- Workspace code helper on `/login`, `.neu-well` QR container on `/whatsapp`, and section eyebrow labels + hero float on `/`.

### Fixed
- Darkened `--neu-muted` to `#575762` for WCAG AA contrast on `#E8E8E8`.
- Fixed `client_admin` sign-out redirect in `AppShell.jsx` to route to `/login`.

## [0.3.0-perf] - 2026-12-15 (Speed & Performance Optimizations)
### Added
- Express HTTP `compression({ threshold: 1024 })` middleware in `apps/api/src/app.js` for JSON responses.
- In-process 60s TTL / 500-entry LRU auth context cache (`authContextCache.js`) saving redundant permissions/modules DB queries in `auth.middleware.js`, with mutation invalidation in `users.routes.js`, `roles.routes.js`, and `admin.routes.js`.
- Dynamic code-splitting (`next/dynamic` with `ssr: false`) for `/template-studio` and `/whatsapp`.
- `npm run db:audit-indexes` (`auditIndexes.js`) and `docs/speed-research-findings.md` with `EXPLAIN (FORMAT JSON)` measurements.

## [1.4.0] - 2026-12-15 (Landing Page, Role-Aware Portals & Deploy Hardening)
### Added
- Full 9-section public marketing landing page (`/`) with interactive Template Studio mini-demo, use-case tabs, quota-mapped plans, and FAQ accordion using multi-hue Neumorphism (`--neu-mint`, `--neu-peach`, `--neu-lavender`).
- Role-aware Overview (`/dashboard`) adapting for `super_admin`, `client_admin` (usage progress bars + onboarding checklist), and `client_staff` (permitted tools only).
- Shared `<ModuleDisabledState>` empty state component and consent/opt-out neumorphic badges on `/contacts`.
- Migration `002_delivery_activity_logs_view.sql` persisting the `delivery_activity_logs` view & performance indexes for `/reports/delivery-logs`.
- Sliding-window API rate limiter (`rateLimit.middleware.js`), production guard on `/whatsapp/:id/confirm-test`, Excel export formula-injection sanitization, and strict `client_id` scoping on `UPDATE` queries.
- Dedicated **Send from Excel / CSV** WhatsApp broadcast flow (`/campaigns/from-excel`) with quick emoji templates and single-user WhatsApp DM preview.

### Fixed
- Separated `/admin/login` (Platform Super Admin only) from `/login` (Client Owner & Staff only).
- Stopped overnight WhatsApp auto-reconnect on server boot (`markStaleDisconnectedOnBoot`) and added active WhatsApp cleanup on web logout (`disconnectAllForClient`).
- Persistent sidebar collapse (`localStorage`), aligned sidebar/button icons, and staff permission-filtered navigation (`hasPerm`).

## [0.2.0-ui] - 2026-12-12 (Hybrid Soft-UI & Full Module Screens)
### Added
- Hybrid Soft-UI (Neumorphism cards, pastel chips, 150ms tactile buttons, inset inputs, progress bars, accessible focus rings, `prefers-reduced-motion`) paired with high-contrast data tables and editable template canvas.
- Interactive Template Studio (`/template-studio`) supporting template selection/upload, click-to-place & drag positioning, direct manual detail entry inside placed spots, dynamic field mapping, and printable/PDF preview.
- Complete Assignment UI module screens: `/super-admin`, `/dynamic-fields`, `/users`, `/contacts`, `/whatsapp`, `/pdf-delivery`, `/reports`, and global What's New release modal.

## [0.1.0] - 2026-12-12 (Phase 1 Foundation)
### Added
- Monorepo setup with npm workspaces (`apps/api`, `apps/web`, `packages/shared`).
- PostgreSQL 16 + Redis 7 Docker Compose setup and DBeaver-ready SQL schema (`001_initial_schema.sql`) covering all 8 assignment areas and 51 application tables (+ `schema_migrations`) with `client_id`-first tenant indexes and `JSONB` dynamic fields.
- Database seed script (`001_seed_foundation.sql`) with Super Admin, demo election & wedding clients, roles, permissions, dynamic fields, and sample contacts (fake test data only).
- Express.js API foundation (`/api/v1`) with consistent response/error handlers, Swagger OpenAPI docs (`/api-docs`), JWT + refresh token authentication, active sessions (`/auth/sessions`), and multi-tenant isolation, RBAC permission, and client limit middlewares.
- Audit logging service for logins, role/permission checks, and security events.
- Next.js (React) + Ant Design frontend foundation (`apps/web`) with authentication, Super Admin / Client Admin workspace shell, interactive PostgreSQL Database & ERD Explorer, and Phase 1 font-test status viewer.
- Section 12 early Proof-of-Concept script (`apps/api/src/scripts/fontTest.js`) verifying Gujarati and Hindi conjunct text rendering in PDFs.
