# AI Powered Social Hub — Codebase Guide

> Plain-language map of every file: what it does, why it exists, and where it's used.
> Use this to answer "what does this button / function / file do?"

---

## 1. Big Picture

```
Browser ──► apps/web (Next.js 15, React, Ant Design v5, neumorphic CSS)
                │  /api/v1/* proxied to API
                ▼
           apps/api (Express + PostgreSQL + Redis/BullMQ + Baileys WhatsApp + Chromium PDF)
                │
                ├── Supabase Postgres (multi-tenant data)
                ├── Upstash Redis (queues, sessions, idempotency)
                └── Cloudinary (PDF file storage; local disk fallback)
```

- **Multi-tenant:** every business row is scoped by `client_id` (the "workspace"). Users belong to a client; `super_admin` sees all clients.
- **RBAC:** `requireModule` / `requirePermission` on every route; frontend mirrors with `hasPermission`.
- **Async work:** campaigns, PDF generation and delivery run on BullMQ workers (separate Vercel daemon), not in the web request.

---

## 2. Frontend — `apps/web/src/`

### 2.1 App Router structure

| Path | What it is |
|---|---|
| `app/layout.jsx` | Root HTML shell: fonts, global CSS, boot-loader splash (`#sh-boot-loader`), mounts `AuthProvider`, `StatusProvider`, `NotificationBridge`, `TrackingEyes`, error listeners. |
| `app/page.jsx` | Public landing page (marketing site). |
| `app/login/page.jsx` | Tenant login card (`AuthLoginCard`) — email/password/workspace code. |
| `app/admin/login/page.jsx` | Separate portal for platform Super Admins only. |
| `app/shop/[slug]/page.jsx` | Direct customer-facing shop URL per workspace (`/shop/motorsports`). Extracts slug, shows sign-in scoped to that shop. |
| `app/(app)/layout.jsx` | Authenticated shell — mounts `AppShell` once (sidebar/topbar) so navigating between pages doesn't re-render the chrome. All 12 app pages live under this group. |
| `app/(app)/*/page.jsx` | The 12 workspace pages (see §2.3). |
| `app/(app)/dev/error-lab/page.jsx` | Dev-only page that deliberately crashes sections to demo error boundaries / chunk recovery. Not for end users. |
| `app/error.jsx`, `global-error.jsx`, `not-found.jsx` | Next.js error / 404 boundaries with neumorphic styling. |
| `middleware.js` | Edge middleware: detects shop subdomains (`wedding-demo.domain.com` → slug), reserved-subdomain list, tenant host routing. |

### 2.2 Shell & global components (`components/`)

| File | What it does / why |
|---|---|
| `AppShell.jsx` | The app frame: sidebar nav (permission-filtered), topbar with client switcher (super_admin), user menu, `<Link prefetch>`, idle route preloading. Wraps every `(app)` page. |
| `AuthLoginCard.jsx` | Reusable login form (email, password, workspace code) used by `/login`, `/admin/login`, `/shop/[slug]`. Shows inline API errors. |
| `BootLoader.jsx` | Hides the server-rendered splash once React mounts (uses `display:none`, not `remove()`, to avoid reconciliation crashes). |
| `TrackingEyes.jsx` | The animated eye-loader mascot — pupils track the cursor (respects `prefers-reduced-motion`). |
| `LoadingScreen.jsx` | Full-screen spinner card (`neu-loader-screen`) shown during heavy transitions. |
| `NavProgress.jsx` | Thin top progress bar that flashes on each client-side route change (cosmetic). |
| `NetworkStatusBar.jsx` | Offline/server-unreachable banner; probes `/health` with backoff when the API is down, shows "reconnecting" state, offers refresh. |
| `SocketStatusChip.jsx` | Topbar chip showing Socket.IO realtime status (connected / paused / reconnecting). |
| `GlobalErrorListeners.jsx` | Window-level handlers: auto-recovers from `ChunkLoadError` (stale deploy) via one guarded reload, reports crashes to `/client-errors`. |
| `ModuleDisabledState.jsx` | Wrapper + `useIsModuleEnabled(key)` hook: if the client's plan/module is disabled, pages render a "module not enabled" panel instead of the feature. Used by every module page. |
| `NotificationBridge.jsx` | Registers the antd v5 `App.useApp()` notification instance into `lib/notify.js` so toasts work app-wide. |
| `WhatsappQrConnectModal.jsx` | Modal that shows the WhatsApp QR code / pairing flow; can be opened from anywhere (e.g. toast action button). |
| `LandingPageEditor.jsx` | Super-admin editor for the public landing page content (navbar, hero, sections) — saves via `/admin/landing-content`. |
| `LandingInteractive.jsx` | Interactive widgets for the public landing page (nav, hero animations). |
| `LandingReveal.jsx` | Scroll-reveal animation wrapper (`lp-reveal` / IntersectionObserver) for landing sections. |

### 2.3 Shared components — `components/shared/` (single source of truth)

| File | What it does / why |
|---|---|
| `AppTable.jsx` | **Every data table in the app.** Wraps antd `Table` with `.neu-table-surface`, auto ASC→DESC→Default sorting (type-aware: numbers/dates/strings, empties last), `⋯ Manage Columns` popover (hide/show, search, Reset, last-column guard, Actions pinned), `tableId` → localStorage persistence, and **server-side mode** (`serverPagination` + `onTableChange`) for API-driven paging/sort. |
| `PageHeader.jsx` | Standard page header: icon chip + title + subtitle + right-side action slot. Replaced 11 copy-pasted header blocks. |
| `StatusTag.jsx` | Colored status pill (`React.memo`). |
| `StatCard.jsx` | KPI metric card (label, value, icon, trend) — `React.memo`. |
| `SkeletonPage.jsx` | Loading skeleton used as `next/dynamic` fallback (150 ms delay, min-height 520) for heavy pages. |
| `SectionErrorBoundary.jsx` | Per-section crash boundary so one broken panel doesn't white-screen the page. |
| `ConfirmDeleteButton.jsx` | Standard "are you sure?" delete button with consistent styling. |
| `ExcelUploadButton.jsx` | Shared "Upload Excel" button + `uploadSpreadsheetFile`/`downloadSpreadsheetSample` helpers (DRY refactor). |
| `ExcelHeaderNotice.jsx` | Banner showing detected Excel header row ("Header found on row N"), lets user override `headerRow`/`mobileColumn` without re-picking the file. |
| `useServerTable.js` | Hook for server-paginated tables: manages `page/pageSize/q/sortBy/sortOrder`, calls API with `?page&limit&paginated=1`, returns `{items,total,tableParams,handleTableChange,setQuery,refetch}` with stale-response guard. |
| `index.js` | Barrel: `export { AppTable, PageHeader, StatusTag, StatCard, ... , useServerTable }`. |

### 2.4 The 12 workspace pages (`app/(app)/`)

| Page | Purpose | Key buttons / actions |
|---|---|---|
| `dashboard` | KPI overview: client usage, recent activity feed, active login sessions, failed jobs. | Refresh data; click-through to sections; super_admin sees all clients. |
| `contacts` | Contact database: search, group filter, consent/opt-out, Excel import/export, bulk add, groups management. | **Add Contact**, **Bulk Upload**, **Import Excel**, **Export**, group create/edit/delete, member manage modal, opt-out toggle, row edit/delete. Table is **server-paginated** (`useServerTable` + `AppTable serverPagination`). |
| `campaigns` | WhatsApp broadcast campaigns: pick template + audience (group/contacts), send, pause/resume/cancel, delivery report. | **New Campaign**, **Send from Excel**, template picker, audience picker, per-campaign report modal, status actions. |
| `whatsapp` | WhatsApp accounts (QR connect, status, daily cap) + sent-message history viewer. | **Connect WhatsApp** (QR modal), disconnect, reconnect, staff access assignment, message search/filter, account select. |
| `template-studio` | Drag-drop WhatsApp template designer: place fields, preview, send test, save layout, apply to campaigns. | Place Field, Generate preview, Save Layout, Send Test, Upload media, Template Apply, bulk row actions, Excel rows table. |
| `reports` | Delivery logs, campaign metrics, storage usage, failed jobs (campaigns+PDFs+imports), audit logs. | Filter by status/type/date, export, drill into failed jobs. |
| `users` | Team members: invite/create staff & admins, edit, activate/deactivate, per-module permission matrix. | **Add Member**, edit modal, Active switch, **Access/Permissions** modal (4-col permission matrix table). |
| `dynamic-fields` | Custom contact fields (text/number/date/select…) with options and ordering. | **Add Field**, edit, activate toggle, reorder, option management. |
| `settings` | Workspace settings: WhatsApp defaults, message templates CRUD. | Template create/edit/delete, field defaults. |
| `super-admin` | Platform admin: all client workspaces, limits/quotas, modules toggle, releases ("What's New"), audit. | Create client (provisions `/shop/<slug>`), edit limits, suspend/activate, module toggles, release editor, per-client usage drill-down. |
| `database-design` | Read-only schema catalog browser (tables/columns documentation). | Browse schema steps/tables. |

### 2.5 Contexts, hooks, libs, services

| File | What it does / why |
|---|---|
| `context/AuthContext.jsx` | Login state, `user`, `activeClientId` (workspace switcher), token refresh, permission cache. Everything auth-related reads from here. |
| `context/StatusContext.jsx` | App health state: browser online, API reachability, stale-data flag, Socket.IO status — feeds `NetworkStatusBar`/`SocketStatusChip`. |
| `hooks/useCachedGet.js` | SWR-style cached GET: tiered TTLs (0 for auth/QR/progress, 5 min for config, 60 s lists), scoped by client+user, auto-invalidated on mutations/switch/logout. |
| `hooks/useBeforeUnload.js` | Warns before leaving with unsaved changes. |
| `hooks/useRetryAfterCountdown.js` | Countdown timer for HTTP 429 `Retry-After` responses. |
| `services/apiClient.js` | The ONLY way pages call the API: attaches auth, tenant/client headers, idempotency keys, retry on 502/03/04, error normalization (`makeApiError`), response cache integration. |
| `services/socketClient.js` | Socket.IO client for realtime updates (message status, QR events); gated by `NEXT_PUBLIC_ENABLE_SOCKET`, auto-backoff after 3 errors. |
| `lib/notify.js` | Toast API: `notifySuccess/Warning/Error/Info(title, description, {action})` — antd v5 notification instance registered by `NotificationBridge`. All action feedback uses this. |
| `lib/permissions.js` | `hasPermission(user, module, action)` + `MODULE_LABELS`/`ACTION_LABELS` for the permission matrix UI. |
| `lib/format.js` | `formatDateTime`, `formatDisplayPhone`, `normalizeKey`, byte/file-size formatting — shared display helpers. |
| `lib/statusColors.js` | antd Tag color maps: `deliveryStatusColor`, `campaignStatusColor`, `activeStatusColor`. |
| `lib/whatsapp.js` | `isWhatsappAccountOnline`, `whatsappSenderOptions` for "Send From" pickers. |
| `lib/excel.js` | `uploadSpreadsheetFile`, `downloadSpreadsheetSample`, `normalizeExcelRows` (preserves original Excel row numbers). |
| `lib/errorMessages.js` | Maps API error codes (`UNAUTHENTICATED`, `WHATSAPP_NOT_CONNECTED`, rate limits…) to friendly title/message/recovery action. |
| `lib/domain.js` | Shop-subdomain helpers: slug extraction, reserved-subdomain list. |

---

## 3. Backend — `apps/api/src/`

### 3.1 Entry & wiring

| File | What it does / why |
|---|---|
| `server.js` | Boots HTTP server, connects DB/Redis, starts BullMQ workers, Socket.IO. |
| `app.js` | Builds the Express app: JSON limits, CORS, Swagger at `/api-docs`, mounts `/api/v1` router, global error handler. |
| `routes/v1.routes.js` | Mounts every module router under `/api/v1` (`/contacts`, `/campaigns`, `/whatsapp`, `/users`, `/admin`, `/reports`, …). |
| `workers/index.js` | BullMQ worker processes: `campaign-send`, `pdf-generate`, `pdf-deliver` — the actual sending/rendering happens here, off the web request. |
| `queues/queueFactory.js` | Creates BullMQ queues + repeatable jobs; `enqueueJob`, `QUEUE_NAMES`. |

### 3.2 Modules (`modules/`)

| Module | Endpoints & purpose |
|---|---|
| `auth` | Login/logout/refresh, session context (`auth.controller/service/routes`). Issues JWT, loads permissions. |
| `users` | CRUD team members, roles assignment, activate/deactivate. `GET /users` now supports `q/page/limit/sortBy`. |
| `roles` | Role definitions + permission matrix data for the Access modal. |
| `contacts` | Contacts CRUD, bulk add, opt-out, Excel import/validate/export, `GET /` (search/groupId + **paginated envelope**), `contactGroups.routes.js` for groups + members. |
| `campaigns` | Campaign CRUD, send/pause/resume/cancel, `from-excel`, per-campaign report; `campaignSend.processor.js` = worker that actually sends WhatsApp messages; `messageTemplates.routes.js` = WhatsApp template CRUD (also powers settings/template pickers). |
| `whatsapp` | Accounts CRUD, QR session status/pairing, staff account access, `GET /messages` (sent history, paginated), `whatsappProvider.adapter.js` = Baileys wrapper, `senderScope.js` = staff-vs-admin sender permissions. |
| `pdf-templates` | PDF template CRUD (Cloudinary-backed files). |
| `pdf-generation` | Generate PDFs from templates + contact data; `pdfGenerate.processor.js` worker, `pdfRenderer.service.js` = Chromium + pdf-lib overlay renderer. |
| `pdf-delivery` | Deliver generated PDFs via WhatsApp; `pdfDeliver.processor.js` worker. |
| `dynamic-fields` | Custom field definitions + options (`/config/fields`), versioning. |
| `reports` | `/overview` KPIs, `/delivery-logs` (paginated), campaign metrics, audit logs, failed-jobs aggregation. |
| `admin` | Super-admin: clients CRUD (provisions shop slug + limits + modules + admin user), usage, audit logs, dashboard/reports. |
| `releases` | "What's New" releases: admin CRUD + client-visible history (`/admin/releases`, `/releases`). |
| `landing-content` | Public landing page content: public read (`/public/landing-content`) + admin write. |
| `health` | `/health` liveness for the NetworkStatusBar probe. |
| `client-errors` | Receives frontend crash reports from `GlobalErrorListeners`. |
| `dev` | Dev-only helpers (error simulation for error-lab). |

### 3.3 Middleware (`middlewares/`)

| File | What it does / why |
|---|---|
| `auth.middleware.js` | `authenticate` — verifies JWT, loads user+permissions, attaches `req.auth`. |
| `tenant.middleware.js` | `requireTenant` — resolves `client_id` from user/header; super_admin may pass `clientId` to impersonate a workspace. |
| `permission.middleware.js` | `requireModule(key)`, `requirePermission(perm)`, `requireRole`, `requireAnyPermission` — RBAC gates. |
| `limit.middleware.js` | `checkClientLimit`/`assertClientLimit` — enforces plan quotas (max users, messages, PDFs, storage). |
| `rateLimit.middleware.js` | Express rate limiters (login, general API). |
| `idempotency.middleware.js` | Dedupes mutating requests via idempotency keys (safe retries). |
| `requestId.middleware.js` | Attaches `X-Request-Id` for tracing/errors. |
| `error.middleware.js` | Central error handler → consistent `{success:false,error:{code,message}}` envelope. |

### 3.4 Config, services, utils

| File | What it does / why |
|---|---|
| `config/env.js` | Validated environment variables (single source). |
| `config/db.js` | `pg` pool + `query`/`withTransaction` helpers. |
| `config/socket.js` | Socket.IO server setup (realtime status/events). |
| `config/cloudinary.js` | Cloudinary SDK config for PDF storage. |
| `config/swagger.js` | OpenAPI spec + Swagger UI at `/api-docs`. |
| `database/migrate.js`, `seed.js`, `verifyWorkflow.js`, `auditIndexes.js` | Schema migrations, seed data, verification scripts, audit-log indexes. `migrations/` + `seeds/` hold the SQL. |
| `services/audit.service.js` | `recordAuditLog` — writes audit trail entries. |
| `services/permissions.service.js` | Loads a user's effective permissions (roles→permissions). |
| `services/authContextCache.js` | Caches auth context; `invalidateAuthContextUser` on permission changes. |
| `services/consentNotifications.service.js` | Notifies on contact consent/opt-out changes. |
| `utils/apiResponse.js` | `sendSuccess(res, {message, data, statusCode})` — the standard envelope. |
| `utils/appError.js` | `AppError` with `statusCode`/`code` for typed API errors. |
| `utils/pagination.js` | **List-endpoint toolkit:** `parseListQuery` (q/page/limit≤100/sortBy allowlist), `buildSearchClause` (parameterized ILIKE), `buildOrderBy` (qualified tiebreaker), `paginatedData` → `{items, pagination:{page,limit,total,totalPages}}`, `wantsPagination`. |
| `utils/spreadsheet.js` | Excel/CSV parsing: `loadSpreadsheetWorksheet`, `detectHeaderRow` (skips junk/title rows), `detectMobileColumn` (≥70% valid phones), `normalizeHeader`. |
| `utils/phone.js` | `digitsOnly`, `phoneLookupKeys` — phone normalization/search keys. |
| `utils/jwt.js`, `password.js` | Token sign/verify, bcrypt hashing. |
| `utils/concurrency.js` | Concurrency limiter for batch sends. |
| `utils/userAgent.js` | Parses user-agent for session/audit display. |

---

## 4. Request lifecycle example (send a campaign)

1. User clicks **Send** on `/campaigns` → `apiRequest('/campaigns/:id/send')`.
2. `apiClient` attaches JWT + `client_id` + idempotency key → Express.
3. `authenticate` → `requireTenant` → `requireModule('campaigns')` → `requirePermission('campaigns.edit')`.
4. Route validates with Zod, enqueues a BullMQ `campaign-send` job, returns 202.
5. Worker (`workers/index.js` → `campaignSend.processor.js`) picks it up, iterates contacts, sends via `whatsappProvider.adapter.js` (Baileys), updates `messages` rows, writes audit log.
6. Frontend gets realtime status via Socket.IO (`socketClient` → `SocketStatusChip`) or polls `/campaigns/:id/report`.

## 5. Quick "what does X do" cheatsheet

- **Columns `⋯` button** → show/hide table columns (per-table, remembered).
- **Column header click** → sort ASC → DESC → default.
- **Search box (contacts)** → server-side name/mobile search, debounced 350 ms.
- **Connect WhatsApp** → opens QR modal; scans with phone to link account.
- **Send Test (template-studio)** → delivers the template to your own number.
- **Access modal (users)** → per-user module/action permission matrix.
- **Client switcher (topbar)** → super_admin impersonates a workspace; staff see own client only.
- **NetworkStatusBar** → appears when API is unreachable; auto-probes recovery.
- **TrackingEyes** → login/boot mascot whose pupils follow your cursor.
- **error-lab** → dev page that intentionally breaks UI pieces to test error boundaries.

---

## 6. Complete API catalog — every endpoint and who calls it

Base URL: `/api/v1` (web proxies it via `next.config.mjs`). All endpoints require `Authorization: Bearer <JWT>` except `/auth/login`, `/public/*`, `/health`.

### Auth — `auth.routes.js`
| Endpoint | Called from | Does |
|---|---|---|
| `POST /auth/login` | `AuthLoginCard` (login, admin/login, shop pages) | Email+password+workspace code → JWT + user context |
| `POST /auth/refresh` | `apiClient` (auto on 401) | Rotates access token |
| `POST /auth/logout` | User menu in `AppShell` | Kills session |
| `GET /auth/me` | `AuthContext` on boot | Current user, role, permissions, client |
| `GET /auth/sessions` | `dashboard` (Active Logins table) | List active sessions/devices |
| `DELETE /auth/sessions/:id` | dashboard | Revoke a session |

### Contacts — `contacts.routes.js` + `contactGroups.routes.js`
| Endpoint | Called from | Does |
|---|---|---|
| `GET /contacts` | contacts page (server-paginated via `useServerTable`), campaigns/template-studio pickers, contacts loadData | List contacts; `?search&q&groupId&page&limit&sortBy` → `{items,pagination}` or legacy array |
| `GET /contacts/export` | contacts **Export** button | Downloads Excel of contacts |
| `POST /contacts` | contacts **Add Contact** modal | Create one contact |
| `POST /contacts/bulk` | contacts **Bulk Upload** | Create many contacts at once |
| `PUT /contacts/:id` | contacts row **Edit** | Update contact |
| `DELETE /contacts/:id` | contacts row **Delete** | Soft-delete |
| `PATCH /contacts/:id/opt-out` | consent **Switch** | Toggle WhatsApp opt-out |
| `POST /contacts/import/validate` | **Import Excel** step 1 | Parse+validate file, return preview/errors |
| `POST /contacts/import` | **Import Excel** step 2 | Commit validated rows |
| `GET /contact-groups` | contacts groups tab, campaigns/template-studio audience pickers | List groups + member counts |
| `POST /contact-groups` | **New Group** | Create group (optionally with members) |
| `POST /contact-groups/:id/members` | group **Manage Members** save | Add members to group |
| `DELETE /contact-groups/:id/members/:contactId` | member remove | Remove one member |
| `PUT /contact-groups/:id` | group **Edit** | Rename/describe |
| `DELETE /contact-groups/:id` | group **Delete** | Soft-delete group |

### Campaigns — `campaigns.routes.js`
| Endpoint | Called from | Does |
|---|---|---|
| `GET /campaigns` | campaigns page | List campaigns (`?q&page&limit&sortBy` supported) |
| `POST /campaigns` | **New Campaign** / wizard | Create campaign (template+audience) |
| `POST /campaigns/from-excel` | **Send from Excel** | Create campaign from uploaded sheet |
| `POST /campaigns/:id/preview` | campaign preview step | Render personalized messages for sample recipients |
| `POST /campaigns/:id/send` | **Send** button | Enqueue BullMQ `campaign-send` job |
| `POST /campaigns/:id/pause` `/resume` `/retry` `/cancel` | row action buttons | Lifecycle controls |
| `GET /campaigns/:id/report` | **Report** modal | Per-recipient delivery stats |

### Message Templates — `messageTemplates.routes.js`
| Endpoint | Called from | Does |
|---|---|---|
| `GET /message-templates` | campaigns picker, settings, template-studio | List WhatsApp templates (`?includeInactive`) |
| `POST /message-templates` | settings/template-studio **New Template** | Create template (header/body/footer/buttons + sample values) |
| `POST /message-templates/:id/clone` | template **Clone** | Duplicate template |
| `PUT /message-templates/:id` | template **Edit** | Update template |
| `DELETE /message-templates/:id` | template **Delete** | Soft-delete |

### WhatsApp — `whatsapp.routes.js`
| Endpoint | Called from | Does |
|---|---|---|
| `GET /whatsapp/accounts` | whatsapp page account cards | List sender accounts + live status |
| `POST /whatsapp/connect` | **Connect WhatsApp** | Start pairing session |
| `GET /whatsapp/:id/qr` | `WhatsappQrConnectModal` (polls) | QR payload/data-URL/pairing code |
| `GET /whatsapp/:id/status` | QR modal + account cards (polls) | Live connection status |
| `POST /whatsapp/:id/confirm-test` | post-connect test | Verify account can send |
| `POST /whatsapp/:id/disconnect` | account **Disconnect** | Drop session |
| `POST /whatsapp/:id/reconnect` | account **Reconnect** | Restart pairing |
| `GET/PUT/DELETE /whatsapp/:id` | account edit/delete | Rename, cap, delete |
| `GET/POST/DELETE /whatsapp/:id/users` | **Staff Access** modal | Assign which staff can use this sender |
| `GET /whatsapp/messages` | sent-message viewer (`?limit=100`, paginated) | Outbound message history w/ contact+account |

### Users & Roles — `users.routes.js`, `roles.routes.js`
| Endpoint | Called from | Does |
|---|---|---|
| `GET /users` | users page, whatsapp staff picker, super-admin drill-down | Team list (`?q&page&limit&sortBy`) |
| `POST /users` | **Add Member** | Create staff/admin (enforces plan user limit) |
| `PUT /users/:id` | **Edit Member** | Update profile/role/active |
| `DELETE /users/:id` | member **Delete** | Soft-delete |
| `GET/PUT /users/:id/permissions` | **Access** modal | Per-user module/action overrides |
| `GET /roles` | Access modal | Role list |
| `POST/PUT /roles` `GET/PUT /roles/:id/permissions` | Access modal | Role CRUD + permission matrix |

### Dynamic Fields — `dynamicFields.routes.js` (mounted at `/config`)
| Endpoint | Called from | Does |
|---|---|---|
| `GET /config/fields` | contacts/custom-data columns, settings, template-studio, dynamic-fields page | Field definitions + options (`?q&page&limit&sortBy`) |
| `POST /config/fields` | dynamic-fields **Add Field** | Create field |
| `PUT /config/fields/:id` | field **Edit** | Update field/options |
| `GET /config/excel-template/:key` | contacts **Download Template** | Sample Excel for import |

### PDF — `pdfTemplates`, `pdfGeneration`, `pdfDelivery`
| Endpoint | Called from | Does |
|---|---|---|
| `GET/POST /pdf/templates` | template library pages | List/create PDF templates |
| `GET/PUT/DELETE /pdf/templates/:id` | template edit/delete | Manage template |
| `GET /pdf/templates/:id/file` | preview | Download template PDF |
| `GET/POST/PUT/DELETE /pdf/templates/:id/mappings` | field-mapping UI | Map template placeholders → dynamic fields |
| `POST /pdf/excel/parse` `/excel/sample` | bulk-generate wizard | Parse Excel rows / sample download |
| `POST /pdf/generate/preview` `/generate/bulk` | generate buttons | Preview single / enqueue bulk PDF jobs |
| `GET /pdf/jobs/:id` | job status poll | Job progress |
| `GET /pdf/documents` `GET /pdf/documents/:id/download` `PATCH .../rename` `GET /pdf/jobs/:id/download-all` | documents list/download | Generated PDF management |
| `POST /pdf/delivery/send` | **Deliver** button | Enqueue `pdf-deliver` worker jobs |
| `GET /pdf/delivery/:jobId/preview` `POST .../retry` `GET .../report` | delivery modal | Preview/retry/report |

### Reports — `reports.routes.js`
| Endpoint | Called from | Does |
|---|---|---|
| `GET /reports/overview` | reports page KPIs | Summary counts, limits, campaigns, audit |
| `GET /reports/delivery-logs` | Delivery Logs table | Unified PDF+message log (`?status&type&search&page&limit&sortBy`) |

### Admin (Super Admin) — `admin.routes.js` (mounted `/admin`)
| Endpoint | Called from | Does |
|---|---|---|
| `GET /admin/dashboard` `/admin/reports` | super-admin KPIs | Platform-wide stats |
| `GET /admin/clients` | Organizations table (`?q&page&limit&sortBy`) | All workspaces + usage counts |
| `POST /admin/clients` | **New Client** wizard | Provisions workspace + limits + modules + admin + `/shop/<slug>` |
| `PUT /admin/clients/:id` `PATCH .../status` | client edit/suspend | Update/suspend workspace |
| `PUT /admin/clients/:id/limits` `.../modules` | Limits/Modules modals | Quotas + enabled modules |
| `POST /admin/clients/:id/assign-admin` | assign admin user | Link admin to client |
| `GET /admin/clients/:id/usage` `.../fields` `POST .../fields` `PUT /admin/fields/:id` | drill-down panels | Per-client usage + custom fields |
| `GET /admin/audit-logs` `/admin/error-logs` | audit/error tables | Platform audit + frontend error reports |

### Releases — `releases.routes.js`
| Endpoint | Called from | Does |
|---|---|---|
| `GET/POST /admin/releases` `PUT/PATCH /admin/releases/:id(/status)` | super-admin Releases tab | "What's New" CRUD + publish |
| `GET /releases` `GET /releases/unseen` `POST /releases/:id/seen` | release-notification UI | Client-facing release history + seen tracking |

### Landing & misc
| Endpoint | Called from | Does |
|---|---|---|
| `GET /public/landing-content` `/public/workspace/:slug` | landing page, shop pages | Public content (cached CDN) |
| `GET/PUT /admin/landing-content` `POST .../reset` | `LandingPageEditor` | Edit/reset landing content |
| `GET /health` `/foundation/blueprint` | `NetworkStatusBar` probe | Liveness + schema info |
| `POST /client-errors` | `GlobalErrorListeners` | Frontend crash reports |
| `GET /dev/simulate/:type` | error-lab page | Dev-only failure simulation |

---

## 7. Hooks inventory — what each does and where it's used

### Custom hooks (`hooks/` + `components/shared/`)
| Hook | What it does | Used by |
|---|---|---|
| `useAuth()` | Current user, `activeClientId`, login/logout, permission checks, workspace switching | Every page via `AppShell`/`AuthContext`; pages call `hasPermission` for button visibility |
| `useStatus()` | Browser online, API reachability, stale-data flag, socket status | `NetworkStatusBar`, `SocketStatusChip`, pages showing offline banners |
| `useIsModuleEnabled(key)` | Whether the client's plan includes a module | Every `(app)` page wrapper → renders `ModuleDisabledState` if off |
| `useCachedGet(path, opts)` | SWR-style cached GET with tiered TTL + tenant/user-scoped keys + auto-invalidation | Dashboard stats, pickers, config data — reduces repeat API calls |
| `useServerTable(endpoint, opts)` | Server pagination/search/sort state machine for `AppTable` | contacts page (first adopter); pattern for wiring other tables |
| `useBeforeUnload(dirty)` | `beforeunload` warning for unsaved forms | Editors (landing editor, template studio) |
| `useRetryAfterCountdown()` | Live countdown for HTTP 429 responses | `apiClient` error UI / rate-limit banners |

### antd / React built-ins used everywhere
| Hook | What it does | Used by |
|---|---|---|
| `Form.useForm()` | Form instance for validation/submit/reset | Every create/edit modal (contact, user, field, template, client) |
| `App.useApp()` | antd v5 context: `notification`, `message`, `modal` | `NotificationBridge` (toasts app-wide) |
| `Modal.useModal()` | Promise-based confirm modals | Delete confirmations |
| `useMemo`/`useCallback`/`useEffect`/`useRef`/`useState` | Standard React state/memoization | Everywhere; refs used for cursor tracking, timers, race guards |
| `React.memo` | Skip re-render if props unchanged | `StatCard`, `StatusTag` (list-heavy pages) |
| `next/navigation` `useRouter`/`usePathname`/`useSearchParams` | Client routing | `AppShell` nav, `NavProgress`, middleware-aware pages |
| `next/dynamic` | Code-split heavy pages | campaigns, whatsapp, template-studio (with `SkeletonPage` fallback) |

---

## 8. Component → usage matrix (where each shared component appears)

| Component | Used on |
|---|---|
| `AppTable` | ALL 26 tables: contacts, groups, campaigns, reports (5), users+permission matrix, dynamic-fields, whatsapp accounts, super-admin (clients+releases), dashboard (3), template-studio (2), settings |
| `PageHeader` | All 12 `(app)` pages |
| `StatusTag` | Status columns everywhere (campaign, delivery, account, user) |
| `StatCard` | dashboard KPIs, reports overview, super-admin stats |
| `SkeletonPage` | `next/dynamic` fallbacks for heavy pages |
| `ModuleDisabledState` | Every `(app)` page (module gate) |
| `SectionErrorBoundary` | Dashboard panels, reports sections, super-admin tabs |
| `ExcelUploadButton` + `ExcelHeaderNotice` | contacts import, campaigns from-excel, template-studio, pdf bulk-generate |
| `ConfirmDeleteButton` | Delete actions in contacts/users/fields/templates/groups |
| `WhatsappQrConnectModal` | whatsapp page + toast "Connect WhatsApp" action |
| `NotificationBridge` | Mounted once in root `(app)/layout` |
| `AuthLoginCard` | `/login`, `/admin/login`, `/shop/[slug]` |
| `TrackingEyes` | Login/boot screens |
| `NetworkStatusBar`/`SocketStatusChip`/`NavProgress` | `(app)/layout` chrome |
| `LandingPageEditor`/`LandingInteractive`/`LandingReveal` | `/` landing + super-admin editor |

---

## 9. Glossary — hard terms worth knowing

| Term | Plain meaning | In this codebase |
|---|---|---|
| **Multi-tenant / tenant** | One app serving many isolated businesses | Each customer = a `client` row; all data scoped by `client_id` |
| **`client_id`** | The tenant key on nearly every table | Set from JWT/`requireTenant`; super_admin can impersonate via `?clientId` |
| **RBAC** | Role-Based Access Control | `roles` → `permissions` → `requireModule`/`requirePermission` middleware; UI hides buttons via `hasPermission` |
| **Module** | A feature area (contacts, campaigns, whatsapp…) that can be enabled/disabled per client plan | `MODULE_KEYS`; gated by `requireModule` + `ModuleDisabledState` |
| **Permission** | A single action (`view`/`add`/`edit`/`delete`/`send`) on a module | `PERMISSIONS.*`; checked server-side always, client-side for UI |
| **JWT** | JSON Web Token — signed proof of identity | Issued at login, sent as `Authorization: Bearer`, verified by `authenticate` |
| **Session** | A logged-in device/browser | `auth/sessions` lists them; dashboard shows "Active Logins" |
| **Idempotency** | Safe retries — same request twice = same result | `idempotency.middleware.js` + keys on mutating calls |
| **BullMQ / worker** | Redis-backed job queue; workers do slow work off the web request | `campaign-send`, `pdf-generate`, `pdf-deliver` on a separate Vercel daemon |
| **Baileys** | Unofficial WhatsApp Web library | `whatsappProvider.adapter.js` keeps a WhatsApp Web session per account |
| **QR pairing** | Scan a QR with your phone to link WhatsApp | `POST /whatsapp/connect` → `GET /:id/qr` polled by `WhatsappQrConnectModal` |
| **Opt-out / consent** | Contact asked to stop receiving messages | `is_opted_out`/`consent_status` on contacts; enforced before sends |
| **ILIKE** | Postgres case-insensitive `LIKE` | Used for `?q`/`?search` via parameterized `%term%` (never string-interpolated) |
| **Pagination envelope** | `{items, pagination:{page,limit,total,totalPages}}` | Returned when `?page`/`?limit`/`?paginated=1` sent; plain array otherwise (backward compatible) |
| **sortBy allowlist** | Whitelist mapping UI column → safe SQL expression | Prevents SQL injection via `ORDER BY` |
| **SWR / tiered cache** | Stale-while-revalidate client cache | `useCachedGet` + `apiClient` cache: 0 ms auth/live, 5 min config, 60 s lists |
| **Hydration** | React attaching to server-rendered HTML | Mismatches cause warnings — fixed via `suppressHydrationWarning` on pre-hydration-mutated nodes |
| **SSR / RSC** | Server-Side Rendering / React Server Components | Next.js App Router; pages are client components (`'use client'`) inside a server shell |
| **Middleware (Next)** | Edge code before pages render | `middleware.js` detects shop subdomains |
| **Middleware (Express)** | Request pipeline functions | `authenticate`→`requireTenant`→`requireModule`→`requirePermission` chain on every route |
| **Zod** | Runtime schema validation | Every POST/PUT body parsed with `schema.parse()` → 400 on bad input |
| **Toast vs Banner** | Transient popup vs persistent inline message | `notify.*` toasts for action results; banners kept for persistent state (suspended workspace, QR errors) |
| **Debounce** | Wait until user stops typing | 350 ms on contacts search → one API call instead of per-keystroke |
| **Race guard** | Ignore stale async responses | `seq` counter in `useServerTable`; `active` flag in effects |
| **Cloudinary** | Cloud file storage for PDFs | `cloudinary.js`; falls back to local disk when env unset |
| **Upstash Redis** | Serverless Redis (TLS `rediss://`) | BullMQ queues, idempotency keys, WhatsApp RPC bridge |
| **Vercel serverless vs daemon** | Functions (web/api) vs long-running container (worker) | web+api on `bom1`, worker daemon on `iad1` — WhatsApp sessions need the always-on worker |
| **`(app)` route group** | Next.js folder that doesn't affect URL | Groups authenticated pages under one layout without `/app` in the path |
| **Dynamic import / chunk** | Lazy-loaded JS bundles | Heavy pages split; `ChunkLoadError` auto-reload handled by `GlobalErrorListeners` |
