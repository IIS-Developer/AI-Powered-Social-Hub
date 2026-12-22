# AI Powered Social Hub

Multi-tenant SaaS platform for **WhatsApp messaging**, **dynamic contact schemas**, **interactive PDF template placement**, and **personalized bulk PDF generation & delivery** — built across **8 phases (Modules 1–13)**.

> **Database Note (Mentor-Approved):** While the initial assignment brief specified MySQL, the platform was built on **PostgreSQL 16** (DBeaver-compatible, 51+ tables across 8 areas + `schema_migrations` + `JSONB` dynamic fields) with mentor approval.

---

## 1. User Roles & Multi-Tenant Architecture

| Role | Portal | Capabilities | Restrictions |
| :--- | :--- | :--- | :--- |
| **Super Admin** | `/admin/login` (direct URL only) | Manage clients/workspaces, assign modules & limits (`users`, `devices`, `whatsapp_accounts`, `monthly_messages`, `monthly_pdfs`, `storage_mb`), configure platform WhatsApp senders, publish What's New releases, edit Landing Page CMS, monitor usage & error logs | Cannot access private client data beyond monitoring |
| **Client Admin** | `/login` (or `<slug>.localhost:3000/login`) | Manage staff & 4-column RBAC permissions, connect WhatsApp accounts within limits, manage dynamic fields, contacts/groups & Excel imports, create message templates & bulk campaigns, upload PDF templates, generate & deliver PDFs, view reports | Cannot exceed Super Admin limits or access other clients |
| **Client Staff** | `/login` | Access only modules, actions (`view`, `add`, `edit`, `delete`, `import`, `export`, `send`), and WhatsApp accounts explicitly assigned to them | Cannot change restricted settings or access other tenants |

**Core Security Invariants:**
- Strict `client_id` isolation enforced in `requireTenant` middleware and every SQL query (never trusted from request bodies).
- Soft-delete (`deleted_at` / `is_active = FALSE`) for business records; message and delivery history is preserved.
- Encrypted WhatsApp credentials (`whatsapp_sessions`), masked `500` error envelopes with `X-Request-Id`, Redis-backed idempotency keys (`Idempotency-Key`), and opt-in optimistic concurrency (`expectedUpdatedAt`).

---

## 2. Tech Stack

- **Frontend (`apps/web`)**: Next.js 15 (App Router) + React 18 + Ant Design 5 + Socket.IO Client
- **Backend (`apps/api`)**: Node.js + Express.js + Socket.IO + Swagger (`/api-docs`) + Baileys (`@whiskeysockets/baileys`)
- **Shared (`packages/shared`)**: Role/module/permission constants, landing content defaults, and Zod validation schemas
- **Database**: PostgreSQL 16 (`apps/api/src/database/migrations/` & `seeds/`)
- **Queue / Cache**: Redis + BullMQ workers (`npm run worker`, `docker-compose.yml` included; falls back to in-process async in local dev)
- **PDF & Excel**: `pdf-lib`, `pdfjs-dist`, `@pdf-lib/fontkit`, `exceljs`, `jszip`

---

## 3. Monorepo Folder Structure

```text
ai-powered-social-hub/
├── apps/
│   ├── api/                        # Express REST API, Socket.IO, Baileys sockets & BullMQ workers
│   │   ├── src/
│   │   │   ├── config/             # db, env, socket, swagger
│   │   │   ├── database/           # migrations/, seeds/, migrate.js, seed.js, verifyWorkflow.js
│   │   │   ├── middlewares/        # auth, tenant, permission, limit, idempotency, rateLimit, error
│   │   │   ├── modules/            # auth, admin, users, roles, dynamic-fields, contacts,
│   │   │   │                       # whatsapp, campaigns, pdf-templates, pdf-generation,
│   │   │   │                       # pdf-delivery, reports, releases, landing-content, client-errors
│   │   │   ├── queues/             # BullMQ queue factory
│   │   │   ├── workers/            # Standalone BullMQ worker entrypoint (src/workers/index.js)
│   │   │   ├── services/           # audit, permissions, authContextCache
│   │   │   └── utils/              # appError, apiResponse, jwt, pagination, phone, spreadsheet
│   │   ├── storage/                # Private local file storage (templates, generated PDFs, WA auth)
│   │   └── tests/                  # Node test runner suites (112 tests)
│   └── web/                        # Next.js 15 App Router frontend
│       └── src/
│           ├── app/                # Pages: /, /login, /admin/login, /dashboard, /super-admin,
│           │                       # /users, /dynamic-fields, /contacts, /whatsapp, /campaigns,
│           │                       # /template-studio, /reports, /settings, /shop/[slug]
│           ├── components/         # AppShell, NetworkStatusBar, SocketStatusChip, shared tables
│           ├── context/            # AuthContext
│           ├── hooks/              # useBeforeUnload, useRetryAfterCountdown
│           ├── lib/                # errorMessages, notify, permissions, domain, format
│           └── services/           # apiClient (retries/timeouts/cache), socketClient
├── packages/
│   └── shared/                     # Shared constants & Zod schemas
├── docs/                           # Obsidian Vault (00-Home, Modules, Runbooks, Bases, Canvases, ERD)
├── samples/                        # Sample CSV & XLSX files (voter, wedding guests, certificates)
├── docker-compose.yml              # Local PostgreSQL + Redis
├── CHANGELOG.md                    # Semantic version history (v1.0.0)
└── package.json                    # npm workspaces root
```

---

## 4. All 8 Phases & 13 Modules Implemented

| Phase | Modules | Key Features |
| :--- | :--- | :--- |
| **Phase 1–2** | Foundation & Auth | Monorepo, PostgreSQL schema/migrations, Swagger (`/api-docs`), JWT + refresh rotation, device sessions, `requireTenant` isolation, Indic/Latin PDF font verification |
| **Phase 3** | Modules 1–3 (Super Admin, Clients, Dynamic Fields) | Super Admin dashboard, 1-step client provisioning, module toggles, usage limits, JSONB dynamic field builder auto-syncing to forms, Excel templates, WhatsApp tags & PDF mappings |
| **Phase 4** | Modules 4–5 (Users, RBAC, Contacts) | Staff CRUD, 4-column permission bundles + overrides, contact CRUD, Excel/CSV validation & import, duplicate detection, opt-out handling, contact groups, formula-safe exports |
| **Phase 5** | Modules 6–8 (WhatsApp, Templates, Campaigns) | Baileys QR/pairing adapter, encrypted session state, internal loopback socket bridge for BullMQ workers, message templates, queued bulk campaigns, pause/resume/retry, delivery reports |
| **Phase 6** | Module 9 (PDF Template Studio) | Multi-page PDF upload, zoom-invariant normalized coordinates (`x_ratio`, `y_ratio`, `width_ratio`, `height_ratio`), font/color/alignment/wrapping controls, live preview |
| **Phase 7** | Modules 10–11 (PDF Generation & Delivery) | Batch PDF generation, custom `{field}` filename patterns, inline PDF renaming, `.ZIP` bulk download, private local storage, ID-locked WhatsApp PDF delivery |
| **Phase 8** | Modules 12–13 (Reports, Releases & Hardening) | Super Admin & Client Admin reports, audit logs, What's New release popups, Landing Page CMS, error-handling hardening, Obsidian docs vault & `v1.0.0` handover |

---

## 5. Quick Start

1. **Install dependencies**:
   ```powershell
   npm install
   ```
2. **Configure environment variables**:
   - Copy `apps/api/.env.example` to `apps/api/.env` and set your PostgreSQL credentials, Redis URL, and JWT secrets.
   - Copy `apps/web/.env.example` to `apps/web/.env`.
3. **Start PostgreSQL (local or Docker) and apply migrations + seed**:
   - See [DBeaver & PostgreSQL Setup Guide](docs/dbeaver-setup.md)
   ```powershell
   npm run db:migrate
   npm run db:seed
   ```
4. **Run API, BullMQ Worker & Next.js dev servers**:
   ```powershell
   npm run dev
   ```
   *(Or run the worker standalone with `npm run worker`.)*
   - Web app: `http://localhost:3000`
   - Super Admin login (direct URL only): `http://localhost:3000/admin/login`
   - Express API health: `http://localhost:4000/api/v1/health`
   - Swagger Docs: `http://localhost:4000/api-docs`

### Seeded Dev Accounts
- **Super Admin (`/admin/login`):** `superadmin@socialhub.local` / `Admin@12345`
- **Client Admin (`/login`):** `admin@election-demo.local` / `Client@12345`

---

## 6. Testing & Verification

```powershell
# Backend unit & integration tests (112 tests)
npm test

# Frontend ESLint (includes no-undef)
npm run lint

# Frontend production build
npm run build

# Gujarati & Hindi PDF font test
npm run test:font

# Database workflow & index checks
npm run db:verify
```

---

## 7. Deployment Architecture

- **Frontend (`apps/web`) — Vercel-ready:** Deploy Next.js to Vercel with `NEXT_PUBLIC_API_BASE_URL`, `INTERNAL_API_BASE_URL`, `NEXT_PUBLIC_SWAGGER_URL`, and `NEXT_PUBLIC_BASE_DOMAIN` pointing to your API host.
- **Backend (`apps/api` + `workers`) — Persistent Node Host:** Deploy on Railway, Render, Fly.io, or a VPS with PostgreSQL 16, Redis, and persistent disk storage for `apps/api/storage/` (Baileys WebSockets and Socket.IO require a persistent server rather than serverless functions).

---

## 8. Documentation & Handover (`docs/`)

- **Obsidian Vault:** Open `docs/` in Obsidian starting at [`docs/00-Home.md`](docs/00-Home.md) (includes `Bases/Project Knowledge Base.base` and `Canvases/System Architecture.canvas`).
- **Architecture & Database:** [`docs/architecture.md`](docs/architecture.md), [`docs/database-erd.md`](docs/database-erd.md), [`docs/database-workflow.md`](docs/database-workflow.md)
- **Test Results & Audits:** [`docs/error-handling-test-results.md`](docs/error-handling-test-results.md), [`docs/day1-test-results.md`](docs/day1-test-results.md), [`docs/AUDIT-REPORT.md`](docs/AUDIT-REPORT.md)
- **Task Tracker & Releases:** [`docs/task-tracker.csv`](docs/task-tracker.csv), [`CHANGELOG.md`](CHANGELOG.md)
