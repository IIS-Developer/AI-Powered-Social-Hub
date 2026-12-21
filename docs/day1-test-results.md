# Day 1 Test Results — AI Powered Social Hub

Recorded against Assignment Section 2 (Definition of Done) and Section 15 (Testing Requirements).

## Automated Suite Results (`npm test` & `npm run build` & `npm run test:font`)

| Test Case | Scenario | Expected Result | Observed Result |
|---|---|---|---|
| Shared constants & field types | Validate roles, permissions, field types, statuses, `source_mode` | All required constants present in `@social-hub/shared` | **Passed** |
| Validation failure case | Invalid email & short password sent to `loginSchema` | Rejected with Zod validation errors | **Passed** |
| Password & JWT security | Hash password with bcrypt, sign & verify JWT, hash refresh token | Bcrypt verifies exact password only; JWT claims match | **Passed** |
| Tenant isolation ("other client's data" / Super Admin scope) | Client user sends forged `body.client_id = 999`; Super Admin calls tenant route | `req.tenantId` stays `2` from JWT; Super Admin gets `403` | **Passed** |
| Staff RBAC & module blocking | Staff without `contacts:import` calls import; disabled module `pdf_templates` accessed | Blocked with `403 FORBIDDEN_PERMISSION` and `403 MODULE_DISABLED` | **Passed** |
| Raw DB error masking | PostgreSQL `23505` duplicate & `ECONNREFUSED` passed to `errorHandler` | Mapped to `409 DUPLICATE_RECORD` and `503 DATABASE_UNAVAILABLE` without leaking SQL | **Passed** |
| Express v1 endpoints & Swagger | `GET /api/v1/health`, `/foundation/blueprint`, `/api-docs.json`, unauth `/auth/me` | Health `200`, blueprint `200` (51 tables), Swagger `200`, `/auth/me` `401` | **Passed** |
| Next.js production build | `npm run build` across `/`, `/dashboard`, `/database-design`, `/login` | Compiles and lints cleanly with exit code `0` | **Passed** |
| Gujarati & Hindi PDF font PoC | Render 10 conjunct names (`શ્રી`, `ક્ષિતિજ`, `क्षितिज`, etc.) | Verify whether `pdf-lib` shapes Indic scripts cleanly | **Tested** (`pdf-lib` failed on `Nirmala.ttc`; HTML-to-PDF overlay generated and recommended) |

## Live PostgreSQL Runtime Checks (Verified)
- `npm run db:migrate`: Created `ai_social_hub` and applied `001_initial_schema.sql`.
- `npm run db:seed`: Seeded Super Admin, 2 demo clients (`election-demo`, `wedding-demo`), 3 client users, 31 permissions, 7 custom fields, 3 demo contacts, and release `0.1.0`.
- `npm run db:verify`: Verified **52** tables (`51` app + `schema_migrations`) and **59** `client_id`-first indexes.
- Live API login & RBAC test against PostgreSQL:
  - `GET /api/v1/health`: `200`, `postgres.status: "connected"`, `tablesCount: 52`
  - Super Admin login + `GET /api/v1/admin/clients`: `200` (`2` clients)
  - Client Admin login + `GET /api/v1/roles`: `200` (`2` tenant roles)
  - Client Staff login + `GET /api/v1/admin/clients`: blocked with **`403`**
  - Logout across all 3 sessions: `200`
