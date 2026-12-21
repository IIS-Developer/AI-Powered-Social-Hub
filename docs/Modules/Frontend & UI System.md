---
title: Frontend & UI System
type: module
status: active
area: Web App
api_prefix: apps/web
key_files:
  - apps/web/src/app/globals.css
  - apps/web/src/services/apiClient.js
  - apps/web/src/services/socketClient.js
  - apps/web/src/components/shared/AppTable.jsx
tags:
  - module
  - frontend
  - nextjs
  - antd
---

# Frontend & UI System

## Stack & Conventions

- **Framework:** Next.js 15 (App Router) + React + Ant Design v5 (`apps/web`).
- **Styling (`globals.css`):** Neumorphic light theme (`#EFEFF2` / `#7B68EE` accent) with explicit overrides preserving `#ef4444` error borders, disabled button muted states, and clean `.ant-form-item-explain-error` spacing.
- **Realtime (`socketClient.js`):** Lazy-loads `socket.io-client` with dynamic per-handshake auth (`getAccessToken`, `getActiveClientId`) and disconnects cleanly on `UNAUTHENTICATED`, `SESSION_REVOKED`, or `TOKEN_EXPIRED`.
- **Layout Rule:** Grid `<Col>` containers holding forms or tables include `minWidth: 0` to prevent horizontal sibling clipping.

Related: [[ui-audit]], [[Modules/Auth, Tenants & RBAC|Auth, Tenants & RBAC]], [[00-Home]].
