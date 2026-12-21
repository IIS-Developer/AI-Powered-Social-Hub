# System Architecture — AI Powered Social Hub

> **Deviation note (mentor-approved):** The assignment spec lists MySQL, but the project was built on **PostgreSQL 16** (DBeaver-compatible) with mentor approval. All tenant isolation, indexing, and JSONB dynamic-field patterns documented below apply to PostgreSQL.

## 1. Modular Monolith Monorepo (`npm workspaces`)

- **`apps/web`** — **Next.js (React App Router) + Ant Design** frontend (`http://localhost:3000`).
- **`apps/api`** — **Node.js + Express.js + Socket.IO** modular monolith REST API (`/api/v1`) + Swagger (`/api-docs`), plus **BullMQ** background workers (`src/workers/index.js`) for campaign sending, bulk PDF generation, and WhatsApp PDF delivery.
- **`packages/shared`** — Shared constants (`roles`, `modules`, `permissions`, `fieldTypes`, `statuses`) and `zod` request validation schemas used by both frontend and backend. Never contains secrets or backend-only logic.

## 2. Multi-Tenant Security & Isolation

1. **Database Level**: Every client-owned table includes `client_id BIGINT NOT NULL REFERENCES clients(id)` with composite indexes placing `client_id` first.
2. **Middleware Level**: `requireTenant` reads `req.auth.clientId` exclusively from the verified JWT + PostgreSQL session (`user_devices`), **never** from `req.body` or query strings.
3. **RBAC + Module Enforcement**: `requireModule` checks `client_modules`, `requirePermission` checks `role_permissions` merged with `user_permission_overrides`, and `checkClientLimit` checks `client_limits` before creation actions.
4. **No Raw DB Errors**: Global `errorHandler` maps `ZodError`, `AppError`, and PostgreSQL error codes (`23505`, `23503`, etc.) to a single JSON error envelope.

## 3. Interactive Template Placement & Generation Plan (Phases 6–7)

The Phase 1 schema already models the user's interactive template workflow:
- Select a template (`pdf_templates` / `pdf_template_versions`)
- Click/draw editable boxes on any PDF page (`pdf_field_mappings` with zoom-invariant normalized `x_ratio`, `y_ratio`, `width_ratio`, `height_ratio`)
- Choose how each slot is populated via `source_mode`:
  - `dynamic_field`: auto-filled from `contacts.custom_data` or Excel columns
  - `manual_entry`: user selects the region on the template and types details directly
  - `hybrid`: mapped field with manual per-run override
- Output PDFs in `generated_documents` link strictly by `contact_id` to prevent cross-recipient mismatches during WhatsApp PDF delivery.
