# Database Workflow — AI Powered Social Hub (PostgreSQL)

This document explains the **end-to-end database workflow**—both how developers/DBeaver initialize and verify PostgreSQL, and how data flows securely across all 51 multi-tenant application tables from Day 1 through Phase 8.

---

## 1. Setup & Migration Workflow (Developer + DBeaver)

```mermaid
flowchart LR
    A["1. PostgreSQL Server (localhost:5432)"] --> B["2. Create DB: ai_social_hub (DBeaver)"]
    B --> C["3. Configure apps/api/.env"]
    C --> D["4. npm run db:migrate (001_initial_schema.sql)"]
    D --> E["5. npm run db:seed (001_seed_foundation.sql + bcrypt hashes)"]
    E --> F["6. npm run db:verify (Verify 38 tables, indexes, constraints)"]
    F --> G["7. Inspect ER Diagram in DBeaver & Run App"]
```

### Commands Reference
| Step | Command | What It Does |
|---|---|---|
| Migrate schema | `npm run db:migrate` | Executes SQL files in `apps/api/src/database/migrations/` inside PostgreSQL and logs `schema_migrations`. |
| Seed test data | `npm run db:seed` | Executes `apps/api/src/database/seeds/001_seed_foundation.sql` and sets `bcryptjs` hashes for demo Super Admin, Client Admins, and Staff. |
| Verify workflow | `npm run db:verify` | Connects to PostgreSQL, verifies all 51 application tables (+ `schema_migrations`), `client_id` tenant indexes, unique constraints, and seed counts. |

---

## 2. Multi-Tenant Data Lifecycle Across the 8 Database Areas

```mermaid
flowchart TD
    SA["Area 1: system_admins"] -->|creates| CL["Area 1: clients (id = client_id)"]
    CL -->|enforces quotas| LIM["client_limits"]
    CL -->|enables features| MOD["client_modules"]

    CL -->|owns users| USR["Area 2: client_users"]
    CL -->|defines roles| ROL["roles -> role_permissions -> permissions"]
    USR -->|assigned| UROL["user_roles & user_permission_overrides"]
    USR -->|JWT refresh & device cap| DEV["user_devices & login_history"]

    CL -->|defines schema| CF["Area 3: custom_fields & custom_field_options"]
    CL -->|stores records| CON["Area 4: contacts (custom_data JSONB + UNIQUE client_id,mobile)"]
    CON -->|grouped in| GRP["contact_groups & contact_group_members"]
    CON -->|imported via| IMP["import_jobs & import_job_errors"]

    CL -->|connects| WA["Area 5: whatsapp_accounts & encrypted whatsapp_sessions"]
    CON -->|opted-out blocked| OPT["opt_out_records"]
    WA -->|queued BullMQ sends| CMP["campaigns -> campaign_recipients -> messages -> message_status_history"]

    CL -->|uploads multi-page PDF| TPL["Area 6: pdf_templates -> pdf_template_versions"]
    TPL -->|interactive boxes| MAP["pdf_field_mappings (x_ratio, y_ratio, source_mode)"]
    MAP -->|merges contact or manual text| JOB["pdf_generation_jobs -> generated_documents (linked by contact_id)"]
    JOB -->|ID-locked WhatsApp send| DEL["document_delivery (UNIQUE client_id,doc_id,contact_id)"]

    CL -->|every critical action| AUD["Area 7: audit_logs & file_storage"]
    SA -->|publishes release notes| REL["Area 8: app_releases -> release_targets -> user_release_views"]
```

---

## 3. Runtime Security & Query Flow (Every API Request)

1. **Authenticate (`auth.middleware.js`)**:
   - Extracts Bearer JWT -> verifies signature -> verifies active, unrevoked session in `user_devices` -> checks `clients.is_active = TRUE` and `client_users.is_active = TRUE`.
2. **Isolate Tenant (`tenant.middleware.js`)**:
   - Sets `req.tenantId = req.auth.clientId` strictly from the verified token + DB lookup (**never** from `req.body` or query params).
   - Blocks `super_admin` from calling client-private operational routes.
3. **Check Module, Permission & Limits (`permission.middleware.js`, `limit.middleware.js`)**:
   - Verifies `client_modules.is_enabled`, effective `role_permissions` + `user_permission_overrides`, and `client_limits` counts.
4. **Execute Tenant-Scoped Query (`db.js`)**:
   - Every SQL query uses parameterized `$1 = req.tenantId` with composite indexes starting with `client_id`.
   - Multi-table mutations wrap inside `withTransaction(...)`.
5. **Audit & Safe Errors (`audit.service.js`, `error.middleware.js`)**:
   - Important events (`LOGIN_SUCCESS`, `LOGIN_FAILED`, `ACCESS_DENIED_*`, `LOGOUT`, `SESSION_REVOKED`) write to `audit_logs`.
   - Database constraint errors (`23505`, `23503`, `ECONNREFUSED`) are mapped to clean API JSON errors without ever leaking raw SQL or table details.
