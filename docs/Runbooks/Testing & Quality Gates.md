---
title: Testing & Quality Gates
type: runbook
status: active
area: QA
api_prefix: N/A
tags:
  - runbook
  - testing
---

# Testing & Quality Gates

## Commands

```bash
# Backend unit & integration tests (Node test runner)
npm test --workspace=apps/api

# Frontend ESLint 9 check
npm run lint --workspace=apps/web

# Frontend production build check
npm run build --workspace=apps/web

# Database migrations & verification
npm run db:migrate
npm run db:verify
```

## Key Test Suites (`apps/api/tests/`)

- `errorHandling.test.js` — Request IDs, CORS, error sanitization, idempotency, optimistic concurrency, client-error rate limiting, ENOENT downloads, campaign pause/failure behavior, prod simulator 404.
- `whatsappStaffAssignment.test.js` — `client_staff` scoping on `/whatsapp/accounts` and `/whatsapp/messages`.
- `tenantIsolation.test.js` — Cross-tenant isolation and RBAC guards.
- `authAndPermissions.test.js` — Refresh rotation, role permission bundles.

Related: [[error-handling-test-results]], [[day1-test-results]], [[00-Home]].
