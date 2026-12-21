---
title: Auth, Tenants & RBAC
type: module
status: active
area: Security
api_prefix: /api/v1/auth
key_files:
  - apps/api/src/modules/auth/
  - apps/api/src/modules/admin/
  - apps/api/src/modules/users/
  - apps/api/src/modules/roles/
  - apps/api/src/middlewares/tenant.middleware.js
  - apps/api/src/middlewares/permission.middleware.js
  - apps/web/src/context/AuthContext.jsx
tags:
  - module
  - security
  - auth
  - rbac
---

# Auth, Tenants & RBAC

## Key Guarantees

- **Strict Tenant Isolation:** `requireTenant` derives `req.tenantId` exclusively from the verified JWT + active `user_devices` session, ignoring spoofed `x-client-id` headers for tenant roles.
- **Role Hierarchy:**
  - `super_admin` — Signs in at `/admin/login` (direct URL only; no public links on `/`, `noindex, nofollow`). Manages organizations, limits, releases, landing CMS, and platform WhatsApp connectors.
  - `client_admin` — Manages their workspace's users, role permissions, WhatsApp accounts, templates, contacts, and campaigns.
  - `client_staff` — Scoped by bundled 4-column RBAC permissions (`view`, `add`, `edit`, `delete`) and explicit WhatsApp account assignments.

Related: [[architecture]], [[database-erd]], [[00-Home]].
