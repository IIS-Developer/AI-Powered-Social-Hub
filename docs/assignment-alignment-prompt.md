# MASTER PROMPT — Assignment Alignment: Remove Premade Templates, Permission Hierarchy, Real-Time + Queues

> Copy everything below the line into a fresh Antigravity session. Self-contained.

---

## ROLE & CONTEXT

You are aligning **AI Powered Social Hub** with its official assignment spec. The product is a **multi-tenant SaaS**: the platform owner (Super Admin) provisions isolated workspaces ("shops" = `clients`) for customers (Client Admins), who run their own business inside — staff, WhatsApp numbers, contacts, campaigns, PDF templates, generated documents, reports.

**Hierarchy (must be enforceable end-to-end):**
`Super Admin → creates/manages Clients → assigns Client Admin → Client Admin creates Client Staff → permissions flow downward; Super Admin retains authority to grant/revoke permissions for ANY user in ANY client.`

**Repo:** npm workspaces — `apps/api` (Express 4, PostgreSQL, JWT+cookies, `/api/v1`), `apps/web` (Next.js 15 + Ant Design 5), `packages/shared`. Redis 7 is in `docker-compose.yml`; `ioredis` is already a dependency. BullMQ tables exist (`sending_queue`, `background_jobs`).

**Key existing mechanics (reuse, don't rebuild):**
- Tenant isolation: `authenticate → requireTenant → requireModule → requirePermission → checkClientLimit`. Super Admin targets a client via `x-client-id` header / `clientId` param — so `/users`, `/roles`, `/users/:id/permissions` endpoints ALREADY work cross-tenant for super admin when that header is sent.
- Frontend: `apiClient.js` sends `x-client-id` automatically; `AuthContext` exposes `clientsList`, `activeClientId`, `selectClientContext`.
- Permission overrides: `PUT /users/:id/permissions` writes `user_permission_overrides`; `PUT /roles/:id/permissions` writes `role_permissions`.
- `requirePermission` currently bypasses checks for `super_admin` and `client_admin`.

**Assignment spec essentials (from the PDF):**
- Module 9: "Each client uploads and manages its own PDF templates" — **there are NO premade templates in the spec.**
- Module 8: campaigns send "in background queues with rate limiting" — never thousands of messages in one API request.
- Module 7: stack includes **Socket.IO** for real-time updates.
- Roles: Super Admin sets limits/modules/fields per client; Client Admin manages staff+permissions; Staff gets only allowed modules/actions.

---

## TASK 1 — REMOVE ALL PREMADE/STARTER TEMPLATES

Preset templates were built but are NOT in the spec. Users may only work with PDFs they upload themselves.

**Backend (`apps/api`):**
1. `src/modules/pdf-templates/pdfTemplates.routes.js`: delete `GET /presets` and `POST /sample` routes and all imports from `./starterPresets.js` (`buildStarterPdfBuffer`, `getStarterDefaultMappings`, `listStarterPresetsMeta`, `resolvePreset`).
2. Delete `src/modules/pdf-templates/starterPresets.js` entirely.
3. `tests/foundation.test.js`: remove the starter-presets test(s) and their imports.
4. Grep the whole repo for `starterPresets|STARTER_TEMPLATE_PRESETS|/pdf/templates/presets|/pdf/templates/sample|presetMapping` and remove every remaining reference (comments, Swagger blocks, docs mentions in API responses).

**Frontend (`apps/web`):**
5. `src/app/template-studio/page.client.jsx`: remove `CARD_PRESETS` array, `presetCategory` state + filter, `showPresetGallery` state, `handleSelectOrCreatePreset`, `handleCreateStarterTemplate`, the "Browse Templates" gallery UI, and any preset-category chips. The studio must open directly on the user's uploaded templates list + upload button.
6. `src/app/page.jsx` (landing) and `components/LandingInteractive.jsx`: update copy that advertises "16 starter designs" / premade templates — say users upload their own PDF designs.
7. Check `pdf-delivery`, `whatsapp`, `dashboard` pages for any preset/sample references and clean them.

**Verify:** `grep -ri "preset\|starter template" apps/` returns nothing functional; `npm test` green; template-studio shows only uploaded templates.

## TASK 2 — SUPER ADMIN PERMISSION AUTHORITY (give/take for ALL users)

The backend mostly supports this already — your job is to verify, close gaps, and build the UI.

1. **Verify cross-tenant permission management works:** with a super-admin JWT + `x-client-id: <clientId>`, confirm these succeed: `GET /users`, `POST /users`, `PUT /users/:id`, `DELETE /users/:id`, `GET /users/:id/permissions`, `PUT /users/:id/permissions`, `GET /roles`, `POST /roles`, `PUT /roles/:id/permissions`. If any route blocks super admin (e.g., `requireRole` misuse or missing tenant resolution), fix it — super admin must NEVER be blocked from managing a client's users/roles/permissions.
2. **Add dedicated Super Admin endpoints** (optional but preferred for clarity + Swagger): under `admin.routes.js`, add `GET /admin/clients/:id/users`, `GET /admin/clients/:id/users/:userId/permissions`, `PUT /admin/clients/:id/users/:userId/permissions`, `GET /admin/clients/:id/roles`, `PUT /admin/clients/:id/roles/:roleId/permissions` — OR simply document that the existing `/users*` + `/roles*` endpoints accept `x-client-id`. Pick ONE approach; do not duplicate logic — thin wrappers that set tenant context are fine.
3. **Frontend — Super Admin page (`/super-admin`):** add a "Client Workspace → Team & Permissions" section:
   - Client selector (reuse `clientsList`/`selectClientContext` from AuthContext — `x-client-id` is already sent automatically).
   - For the selected client: list client users (name, email, role, active), list roles with their permission matrix.
   - Per-user permission override editor (allow/deny per permission code) hitting the verified endpoints; per-role permission assignment.
   - All mutations must write `audit_logs` entries (actor = super admin, target client recorded).
4. **Client Admin parity check:** confirm `/users` page already lets client_admin create staff, assign roles, and set permission overrides — it should; fix only if broken. Client admin must NOT be able to touch permissions outside their own `client_id` (already enforced — verify with a test).
5. **Guardrail:** `requirePermission` bypass for `client_admin` means admins implicitly have all permissions — keep this, but ensure staff (`client_staff`) permission checks are strict and overrides (allow/deny) actually work. Add/extend tests in `foundation.test.js` or a new `tests/permissions.test.js` covering: staff denied without permission, staff allowed via override, client admin cannot cross tenants, super admin CAN manage any client's permissions.

## TASK 3 — REAL-TIME UPDATES WITH SOCKET.IO

Assignment stack requires Socket.IO. Install and wire it for live progress — this pairs with Task 4.

1. `cd apps/api && npm i socket.io` and `cd apps/web && npm i socket.io-client` (versions ≥7 days old).
2. API: create `src/config/socket.js` — attach Socket.IO to the HTTP server in `server.js` (share the same port; `createServer` + `app` listen). Auth the socket handshake with the same JWT/cookie logic as `authenticate` (extract `sh_access_token` cookie or Bearer, verify, resolve `clientId`); join sockets to room `client:<clientId>`; super admin joins `admin` room.
3. Emit events (names are suggestions — keep consistent):
   - `campaign:progress` `{ campaignId, sent, failed, total, status }` during campaign send loops.
   - `pdf:job:progress` `{ jobId, completed, failed, total, status }` during bulk generation.
   - `pdf:delivery:progress` `{ jobId, sent, failed, skipped, total }` during delivery.
   - `whatsapp:status` `{ accountId, status, phoneNumber }` on connect/QR/disconnect (emit to the owning client room).
   - `notification` for generic events if trivial.
4. Frontend: create `apps/web/src/services/socketClient.js` — lazy singleton connecting to `NEXT_PUBLIC_API_BASE_URL` origin (strip `/api/v1`), with JWT from the auth cookie (credentials include) or token; auto-reconnect; expose `subscribe(event, cb)`/`unsubscribe`. Wire into: whatsapp page (live account status instead of/in addition to polling), template-studio or pdf-delivery (job progress bars), dashboard (live counts if easy). Disconnect on logout (`AuthContext.logout` → `socketClient.disconnect()`).
5. Keep it resilient: socket failure must NEVER break REST flows — all existing polling/fetch stays as fallback.

## TASK 4 — BACKGROUND QUEUES WITH BULLMQ (no more synchronous sends)

Assignment: "Sending runs in background queues with rate limiting and duplicate-send prevention. Never send thousands of messages in one API request." Same for bulk PDF generation and PDF delivery.

1. `cd apps/api && npm i bullmq` (ioredis already installed). Redis URL from `env.redisUrl`.
2. Create `src/queues/` — e.g., `queueFactory.js` (Queue + Worker factory with Redis connection, `defaultJobOptions`), and queues: `campaign-send`, `pdf-generate`, `pdf-deliver`.
3. Create `src/workers/` — worker entry `workers/index.js` started via a new script `npm run worker` (`node --watch src/workers/index.js` in dev). Workers must:
   - Campaign send: move the per-recipient loop OUT of `executeCampaignSend` in `campaigns.routes.js` into a job processor — enqueue `{ campaignId, tenantId }`, process recipients in batches with the existing delay/rate-limit/daily-cap/opt-out logic, emit `campaign:progress` socket events, update `campaign_recipients`/`messages`/`campaigns` status exactly as today. The `POST /campaigns/:id/send` endpoint becomes: validate → mark `processing` → `queue.add()` → return `202`-style success immediately with job info.
   - PDF bulk generation: `POST /pdf/generate/bulk` enqueues `{ jobId, tenantId, payload }` and returns immediately; worker does the batched render loop, emits `pdf:job:progress`, writes `generated_documents` + `file_storage` as today.
   - PDF delivery: `POST /pdf/delivery/send` enqueues per-job delivery; worker sends documents with cap checks, emits `pdf:delivery:progress`, writes `document_delivery` rows as today.
   - Keep ALL existing business logic (tenant scoping, opt-out, ID-lock unique constraint, audit logs) — this is a transport change, not a logic rewrite. Wrap multi-write sections in the existing `withTransaction`.
   - Duplicate-send prevention: check campaign status before enqueueing; recipients already `sent` are skipped by the existing query — preserve that.
4. Frontend: pages that currently await full completion (`/whatsapp` campaign send, template-studio bulk generate, pdf-delivery send) should show progress via socket events + poll job status endpoints (`GET /pdf/jobs/:id`, campaign report) — keep existing endpoints working; they now reflect background progress.
5. Graceful shutdown: workers close on SIGINT/SIGTERM; `server.js` unchanged for API. Document `npm run dev` should ideally start api+web+worker — update root `package.json` dev script to include the worker (`concurrently` already used) OR document `npm run worker` separately — prefer including it in `dev`.
6. Update Swagger comments for changed endpoints (send/bulk now return "queued" responses).

## TASK 5 — CLEANUP & DOCS

- `docs/task-tracker.csv`: mark WhatsApp/campaigns/PDF tasks appropriately; add notes for queues + socket.io.
- `CHANGELOG.md`: new entry (e.g., `0.6.0-assignment-alignment`) listing: premade templates removed, super-admin permission management, Socket.IO, BullMQ workers.
- `README.md`: update feature list (remove starter templates mention if present; add queues/worker commands).
- `docs/architecture.md`: update stack section (Socket.IO added; BullMQ now implemented).
- Do NOT touch: database engine (PostgreSQL stays), migrations schema, git history/branches.

## CONSTRAINTS (hard rules)

- PostgreSQL stays — no MySQL conversion, no schema changes unless a queue/job table column is truly required (prefer existing `sending_queue`/`background_jobs`).
- Tenant isolation is sacred: every new query stays `client_id`-scoped; workers must re-verify tenant context from DB (never trust job payload alone for authz — payload carries IDs, worker re-loads rows scoped by client_id).
- No secrets in code; `.env` untouched.
- `npm test` must stay green (update tests only where behavior legitimately changed — e.g., send endpoints now return queued responses; add new tests for permission hierarchy + queue enqueue).
- `npm run build` (web) must pass.
- Keep code style consistent: ESM, existing middleware/utils, `sendSuccess`/`sendError`, inline zod schemas, audit logs for mutations.
- Everything must remain "not too heavy": Socket.IO + BullMQ are required by spec; no other new deps without justification.

## ACCEPTANCE CRITERIA

1. `grep -ri "starterPresets\|CARD_PRESETS\|templates/presets\|templates/sample" apps/` → no functional references.
2. Template Studio shows ONLY user-uploaded templates; upload→map→generate→deliver flow intact.
3. Super Admin UI can select any client and manage that client's users/roles/permissions; staff restrictions verified by tests.
4. Campaign send, bulk PDF generation, and PDF delivery all enqueue BullMQ jobs and return immediately; workers process them with progress events on Socket.IO rooms; UI shows live progress.
5. Socket connects after login, receives `whatsapp:status`/`campaign:progress`/`pdf:job:progress` events, disconnects on logout.
6. `npm test` + `npm run build` green; Swagger updated; CHANGELOG/docs updated.

## END OF PROMPT
