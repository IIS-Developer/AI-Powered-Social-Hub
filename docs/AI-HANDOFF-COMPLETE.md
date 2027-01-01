---
title: AI Complete Project Handoff & System Inventory
type: architecture
status: active
area: Full Platform
tags:
  - architecture
  - handoff
  - moc
---

# AI Powered Social Hub — Complete Project Handoff (`v1.0.0`)

> [!info] Purpose of This Document
> This is the single source of truth to bring any AI assistant or engineer **100% up to speed** on what has been built, every panel/route, every source file, all security/error-handling guarantees, current test status, and remaining deployment gaps.

---

## 1. Platform Summary & Stack

- **What it is:** Multi-tenant SaaS web application for **WhatsApp messaging**, **dynamic JSONB contact CRM**, **interactive PDF template placement**, **personalized bulk PDF generation**, and **ID-locked WhatsApp PDF delivery**.
- **Monorepo:** `npm workspaces` (`apps/web`, `apps/api`, `packages/shared`).
- **Frontend (`apps/web`):** Next.js 15 (App Router), React 18, Ant Design 5, Socket.IO Client, `pdfjs-dist`.
- **Backend (`apps/api`):** Node.js (ESM), Express.js, Socket.IO, Swagger (`/api-docs`), `@whiskeysockets/baileys`, `pdf-lib` + `@pdf-lib/fontkit`, `exceljs`, `jszip`, BullMQ + `ioredis`.
- **Database:** PostgreSQL 16 (51+ tables across 8 areas + `schema_migrations`, mentor-approved over MySQL).
- **Queue/Cache:** Redis + BullMQ (`npm run worker`), with dev-only in-process async fallback (`NODE_ENV !== 'production'`).

---

## 2. Portals, Panels & Frontend Routes (`apps/web/src/app/`)

| Route | Portal / Access | File(s) | Implemented Functionality |
| :--- | :--- | :--- | :--- |
| `/` | Public | `page.jsx`, `LandingInteractive.jsx`, `LandingReveal.jsx` | CMS-driven public landing page with Client Login (`/login`) and Primary CTA. Zero public links to `/admin/login`. |
| `/shop/[slug]` | Public / Tenant | `shop/[slug]/page.jsx` | Branded workspace portal resolved by slug via `GET /public/workspace/:slug`. |
| `/login` | Client Admin / Staff | `login/page.jsx`, `AuthLoginCard.jsx` | Tenant login (supports subdomain `<slug>.localhost:3000` and multi-shop disambiguation), `useRetryAfterCountdown` on 429, `httpOnly` cookie + JWT session, **Forgot password?** modal (email + 10-digit WhatsApp number). |
| `/reset-password` | Public (Token-Gated) | `reset-password/page.jsx` | Separate-tab password reset form (`New Password` + `Confirm New Password`), validates 15-minute single-use `password_reset_tokens`, clears existing client cookies, and redirects to `/shop/<slug>` or `/login`. |
| `/admin/login` | Super Admin (Direct URL only) | `admin/login/page.jsx`, `admin/login/layout.jsx` | Hidden Super Admin login (`robots: noindex, nofollow`, `x-auth-portal: admin`). |
| `/dashboard` | Client Admin / Staff / Super Admin | `dashboard/page.jsx` | Workspace overview: contacts, WhatsApp senders, campaign/PDF metrics, 80% quota warnings, What's New release popup (`releases/unseen`), wrapped in `SectionErrorBoundary`. |
| `/super-admin` | Super Admin | `super-admin/page.jsx` | 1-step client provisioning, client edit/activate/suspend, module toggles, usage limits, Client Admin Access management, per-client dynamic field builder, What's New release publisher (draft/publish/target), audit logs, and error logs viewer. |
| `/contacts` | Client (`contacts`) | `contacts/page.jsx` | Dynamic-field contact CRUD, Excel/CSV upload & row-level validation preview, duplicate detection, opt-out flags, contact groups, member management, formula-safe `.xlsx`/`.csv` export, optimistic concurrency (`expectedUpdatedAt`). |
| `/dynamic-fields` | Client / Super Admin (`dynamic_fields`) | `dynamic-fields/page.jsx` | Custom field builder (`text`, `number`, `mobile`, `email`, `date`, `dropdown`, `textarea`, `checkbox`, `radio`) stored in `contacts.custom_data` JSONB + live Contact Form Preview. |
| `/users` | Client Admin (`users`) | `users/page.jsx` | Staff account CRUD, 4-column RBAC permission bundles (`view`, `add`, `edit`, `delete` + `import`/`export`/`send`) with `Inherit / Allow / Deny` overrides, self-lockout & privilege-escalation protection. |
| `/whatsapp` | Client / Super Admin (`whatsapp`) | `whatsapp/page.jsx`, `whatsapp/page.client.jsx`, `WhatsappQrConnectModal.jsx` | Multi-account Baileys QR/pairing connect, live status (`active`, `qr_ready`, `qr_expired`, `needs_reconnect`, `disconnected`), staff sender assignment, disconnect/remove, and 2-pane Sent Messages history (`GET /whatsapp/messages?limit=100`). |
| `/campaigns` | Client (`campaigns`) | `campaigns/page.jsx`, `campaigns/page.client.jsx` | Two modes: **Contacts/Group Campaign** & **Send from Excel / CSV** (with live `{tag}` validation, clickable `+column` pills, WhatsApp live preview), start/pause/resume/retry/cancel, real-time progress, and **Delivery Report** modal with campaign-level `failure_reason` + per-recipient Failure Reason column. |
| `/template-studio` | Client (`pdf_templates`, `pdf_generation`, `pdf_delivery`) | `template-studio/page.jsx`, `template-studio/page.client.jsx` | **Quick Edit** & **Manual Settings** modes: multi-page PDF upload (`pdfjs-dist`), drag/draw normalized field boxes (`x_ratio`, `y_ratio`, `width_ratio`, `height_ratio`), font/color/alignment/wrapping, Excel or Contact Group source, Test PDF preview, **PDF Filename Pattern** (`{first_name}-invite` with live preview), bulk generation, **inline PDF rename** (`PATCH /pdf/documents/:id/rename`), `.ZIP` bulk download, and ID-locked WhatsApp PDF delivery. |
| `/reports` | Client Admin (`reports`) | `reports/page.jsx` | Campaign delivery metrics, PDF generation/delivery summaries, usage counts, and delivery logs. |
| `/settings` | Client / Super Admin (`message_templates`) | `settings/page.jsx`, `LandingPageEditor.jsx`, `SidebarAccessEditor.jsx` | WhatsApp Message Templates CRUD (premade + custom, live WhatsApp chat preview) + Super Admin sub-tabs (**Message Templates**, **Landing Page**, **Sidebar Access**, **Data & Backup**). |
| `/database-design` | Admin / Dev | `database-design/page.jsx` | Interactive schema & DBeaver setup reference. |
| `/dev/error-lab` | Super Admin (`NODE_ENV !== 'production'`) | `dev/error-lab/page.jsx` | Interactive error/timeout/500/429/disconnect simulator UI backed by `/api/v1/dev/simulate/:type`. |

---

## 3. Complete File Inventory

### A. Backend (`apps/api/src/`)
- **Entry & App:** `server.js` (HTTP + Socket.IO + `markSocketOwnerProcess()` + graceful SIGTERM shutdown), `app.js` (Express, Helmet, CORS, rate limiters, Swagger, loopback `/internal/whatsapp/:action` bridge, `notFoundHandler`, `errorHandler`), `routes/v1.routes.js`.
- **Config (`config/`):** `db.js` (PostgreSQL pool, `PG_STATEMENT_TIMEOUT_MS`, `withTransaction` deadlock retry), `env.js`, `socket.js` (Socket.IO auth + `user_devices` revocation check + Redis pub/sub bridge), `swagger.js`.
- **Database (`database/`):** `migrate.js`, `seed.js`, `verifyWorkflow.js`, `auditIndexes.js`; migrations `001_initial_schema.sql` through `005_error_handling_hardening.sql`; seeds `001_seed_foundation.sql`, `002_seed_premade_templates.sql`.
- **Middlewares (`middlewares/`):** `auth.middleware.js`, `tenant.middleware.js`, `permission.middleware.js`, `limit.middleware.js`, `idempotency.middleware.js`, `rateLimit.middleware.js`, `requestId.middleware.js`, `error.middleware.js`.
- **Modules (`modules/`):**
  - `auth/`: `auth.routes.js`, `auth.controller.js`, `auth.service.js`, `passwordReset.routes.js`, `passwordReset.service.js`, `verifySend.routes.js`
  - `admin/`: `admin.routes.js`, `backup.routes.js`, `backup.service.js`, `sidebarSettings.routes.js`
  - `users/`: `users.routes.js`
  - `roles/`: `roles.routes.js`
  - `dynamic-fields/`: `dynamicFields.routes.js`
  - `contacts/`: `contacts.routes.js`, `contactGroups.routes.js`
  - `whatsapp/`: `whatsapp.routes.js`, `whatsappProvider.adapter.js`, `senderScope.js`
  - `campaigns/`: `campaigns.routes.js`, `campaignSend.processor.js`, `messageTemplates.routes.js`
  - `pdf-templates/`: `pdfTemplates.routes.js`
  - `pdf-generation/`: `pdfGeneration.routes.js`, `pdfGenerate.processor.js`, `pdfRenderer.service.js`
  - `pdf-delivery/`: `pdfDelivery.routes.js`, `pdfDeliver.processor.js`
  - `reports/`: `reports.routes.js`
  - `releases/`: `releases.routes.js`
  - `landing-content/`: `landingContent.routes.js`
  - `client-errors/`: `clientErrors.routes.js`
  - `dev/`: `dev.routes.js`
  - `health/`: `health.routes.js`
- **Queues & Workers:** `queues/queueFactory.js`, `workers/index.js` (`campaign-send`, `pdf-generate`, `pdf-deliver`).
- **Services & Utils:** `services/audit.service.js`, `services/authContextCache.js`, `services/permissions.service.js`; `utils/apiResponse.js`, `appError.js`, `concurrency.js`, `jwt.js`, `pagination.js`, `password.js`, `phone.js`, `spreadsheet.js`; `scripts/fontTest.js`.
- **Tests (`apps/api/tests/` — 13 files, 112 tests):** `bundledPermissions.test.js`, `concurrentRefresh.test.js`, `contactsGroups.test.js`, `dataIntegrity.test.js`, `errorHandling.test.js`, `foundation.test.js`, `permissions.test.js`, `rbac-hardening.test.js`, `sessionScopeMismatch.test.js`, `tenantIsolation.test.js`, `userSelfProtection.test.js`, `whatsappStaffAssignment.test.js`, `whatsappStaffFilter.test.js`.

### B. Frontend (`apps/web/src/`)
- **Error Boundaries & Shell:** `app/layout.jsx`, `app/globals.css`, `app/error.jsx`, `app/global-error.jsx`, `app/not-found.jsx`, `middleware.js` (subdomain & cookie scope).
- **Components (`components/`):** `AppShell.jsx`, `AuthLoginCard.jsx`, `BootLoader.jsx`, `GlobalErrorListeners.jsx`, `LandingInteractive.jsx`, `LandingPageEditor.jsx`, `LandingReveal.jsx`, `LoadingScreen.jsx`, `ModuleDisabledState.jsx`, `NavProgress.jsx`, `NetworkStatusBar.jsx`, `NotificationBridge.jsx`, `SocketStatusChip.jsx`, `TrackingEyes.jsx`, `WhatsappQrConnectModal.jsx`, and `components/shared/` (`AppTable.jsx`, `PageHeader.jsx`, `SectionErrorBoundary.jsx`, `StatusTag.jsx`, `useServerTable.js`).
- **Context, Hooks, Lib, Services:** `context/AuthContext.jsx`; `hooks/useBeforeUnload.js`, `useRetryAfterCountdown.js`; `lib/domain.js`, `errorMessages.js`, `format.js`, `notify.js`, `permissions.js`, `statusColors.js`, `whatsapp.js`; `services/apiClient.js`, `socketClient.js`.

### C. Shared (`packages/shared/src/`)
- `constants/`: `fieldTypes.js`, `landingContent.js`, `modules.js`, `permissions.js`, `roles.js`, `statuses.js`, `index.js`.
- `validation/`: `auth.schema.js`, `index.js`.

---

## 4. Key Architectural & Reliability Fixes Already Implemented

1. **Cross-Process Baileys Socket Bridge (Local/VM):** `server.js` owns `activeSockets` and exposes `/internal/whatsapp/:action` (`live-status`, `send-text`, `send-document`) over loopback + HMAC header so `workers/index.js` can send via live sockets.
2. **Campaign State Integrity:** Fixed `'skipped'` check-constraint crash (`status = 'processing'`), added pre-loop live-status check + outer `try/catch` so campaigns never hang in `processing`, required real `sent.key.id` from Baileys, fixed `onWhatsApp()` empty-array (`[]`) handling as `NOT_ON_WHATSAPP`, and added `failure_reason` to `GET /campaigns/:id/report` and the Report UI.
3. **WhatsApp Messages & Disconnect Fixes:** Fixed SQL bind-parameter mismatch (`08P01`) and ambiguous `ORDER BY ..., id DESC` in `GET /whatsapp/messages` + `pagination.js`; fixed missing `notifyWarning` import in `whatsapp/page.client.jsx`; added `connect_error` disconnect guard in `socketClient.js`.
4. **Custom PDF Filenames & Inline Rename:** Added `filenamePattern` resolution + sanitization (`pdfGenerate.processor.js`), `PATCH /api/v1/pdf/documents/:id/rename` (`pdfGeneration.routes.js`), live preview + inline table rename (`template-studio/page.client.jsx`), and deduplicated `.ZIP` entries.
5. **Frontend Error Guardrails:** Enabled `'no-undef': 'error'` in `apps/web/eslint.config.mjs`, fixed all 12 hidden `ReferenceError`s (`contacts/page.jsx`, `template-studio/page.client.jsx`), restored `#ef4444` error borders & disabled button styles in `globals.css`, and replaced the misaligned `<pre>` tag mirror in `campaigns/page.client.jsx`.

---

## 5. Current Verification Status & Known Vercel Serverless Gaps

- **Tests & Build (Locally Verified):**
  - `npm test --workspace=apps/api`: **112 / 112 passing**
  - `npm run lint --workspace=apps/web` (`no-undef: error`): **0 errors** (1 warning in `NetworkStatusBar.jsx:25`)
  - `npm run build --workspace=apps/web`: **17 / 17 routes compiled**
- **If Deploying to Vercel (See [[Vercel-Deployment-Guide.pdf]]):**
  - **Already ready:** `apps/web` (use `NEXT_PUBLIC_API_BASE_URL=/api/v1` + `INTERNAL_API_BASE_URL` rewrite so `sameSite: 'lax'` refresh cookies work).
  - **Required code changes before Vercel production cutover:**
    1. Move Baileys socket management (`connect`/`qr`/`status`/`disconnect`/`send`) into the stateful Worker Daemon bridged via **Redis** (required in production).
    2. Migrate PDF template/document storage from local disk (`env.storageRoot`) to **Vercel Blob** (or S3).
    3. Update `findBrowserBinary()` in `pdfRenderer.service.js` to read `process.env.CHROMIUM_PATH` (`/usr/bin/chromium`) for Linux containers.
    4. Socket.IO (`server.js`) does not run inside `src/app.js` serverless functions (UI falls back to REST polling unless Socket.IO runs on a stateful host).

---

## 6. Recent Platform Updates (`2026-12-31` – `2027-01-01`)

1. **Global Usernames & One-Time Reset Link + OTP Flow (Client Workspaces Only):**
   - **Migrations:** `011_password_reset_tokens.sql`, `012_pending_password_reset_delivery.sql`, `013_client_users_username.sql`, and `014_reset_otp_no_timer.sql` (`expires_at` nullable, `superseded_at`/`locked_at`/`failed_otp_attempts`, and `password_reset_otps`).
   - **Backend (`passwordReset.routes.js`, `passwordReset.service.js`, `email.service.js`, `users.routes.js`, `admin.routes.js`):**
     - `POST /api/v1/auth/forgot-password`: Strict `{ email, username, clientCode? }` schema, issues a one-time `#token=` link with no expiry timer (`RESET_LINK_MAX_AGE_DAYS=0`), supersedes prior links, queues offline links without time-based drops, and flushes only the newest valid link per user on QR connect.
     - `POST /api/v1/auth/reset-password/validate`, `/request-otp` (`whatsapp` or `email` via `EMAIL_DRIVER=gmail_api`), and `/confirm`: verifies HMAC-hashed 6-digit OTP (`OTP_TTL_SECONDS=300`, 5 attempts per OTP, 10 lifetime failures lock the link), enforces shared password policy, revokes `user_devices` sessions, clears cookies, and records `PASSWORD_CHANGED` + reset lifecycle events in `audit_logs` without secrets.
     - Sends a 15-minute single-use `/reset-password?token=...` link via the **client organization's own connected WhatsApp account** (never Super Admin). If no WhatsApp sender is connected or sending fails while offline, queues `pending_delivery = TRUE, pending_reset_url` and auto-flushes via `flushPendingPasswordResetsForClient()` in `whatsappProvider.adapter.js` as soon as the client admin scans their QR code (dropping any links past `expires_at`).
     - `POST /api/v1/auth/reset-password`: Validates SHA-256 `token_hash`, updates `password_hash` only for that `(client_id, user_id)`, marks `used_at`, revokes all active `user_devices` sessions, and clears `sh_client_access_token` / `sh_client_refresh_token` cookies so clicking **Continue to Sign In** never auto-logs into another tab's `Client Admin` session.
     - `client_users.mobile` is now required on user creation (`users.routes.js` & `users/page.jsx`) using `PhoneNumberInput` (updated from deprecated `addonBefore` to `Space.Compact`) and single non-stacked `validatePhoneValue` validation.
   - **Tests:** `apps/api/tests/passwordReset.test.js` (3 tests covering phone normalization, email+phone verification, cooldown, tenant isolation, offline queue + flush on connect, and expiry drop).

2. **Super Admin Sidebar Access Editor (Global Default + Per-Organization Overrides):**
   - **Shared & DB:** `packages/shared/src/constants/sidebar.js` (`SIDEBAR_KEYS`, `resolveSidebarConfig`), migration `010_sidebar_settings.sql` (`platform_sidebar_settings` + `clients.sidebar_config`), plus `ensureSidebarSchema()` in `sidebarSettings.service.js`.
   - **API & UI:** `GET/PUT /api/v1/admin/sidebar-settings` & `POST /api/v1/admin/sidebar-settings/reset` (`sidebarSettings.routes.js`), `SidebarAccessEditor.jsx` in `/settings`, `/auth/me` + login `sidebarConfig` propagation (`Cache-Control: no-store`), and enforcement in `permissions.js` + `AppShell.jsx` (`super_admin` never locked out).
   - **Tests:** `apps/api/tests/sidebarSettings.test.js`.

3. **Unified Status & Label Design System (`docs/status-style-audit.md`):**
   - Defined 6 WCAG AA (`>= 4.5:1`) CSS token sets (`--sh-tag-{success,info,warning,danger,neutral,accent}-*`) and `--sh-tag-shadow: none` in `globals.css`.
   - Replaced `statusColors.js` with `getStatusTone()`, `formatStatusLabel()`, `STATUS_TONES`, and `STATUS_TONE_PALETTE`; extended `StatusTag.jsx` and delegated `StatusDot` to `<StatusTag dot />`; migrated all pages; added `Badge` alongside `Tag` in ESLint `no-restricted-imports`.
   - **Tests:** `apps/api/tests/statusTags.test.js`.

4. **Session Replacement, UI Alignment & Cleanup:**
   - **Instant Multi-Device Logout:** `socket.js` joins `user:${actorType}:${userId}`, `auth.service.js` emits `session:replaced` when prior sessions are revoked, and `AuthContext.jsx` listens via `socketClient.subscribe('session:replaced', ...)` plus a throttled `/auth/me` visibility/20s heartbeat.
   - **UI Fixes:** Added `setItems` to `useServerTable.js` for instant Contacts Opt-Out toggle; removed `WhatsApp` (`• Unchecked`) column & `All WhatsApp` filter from `contacts/page.jsx`; added dedicated **Role** column in `users/page.jsx` and `flex-shrink: 0` on `.sh-status-tag`; added `forceRender` to `FormModal` in `SendVerifyModal.jsx` and `AuthLoginCard.jsx` (fixing unconnected `useForm` warnings); removed the mobile hamburger button beside **Start Free Trial** in `LandingInteractive.jsx`.
