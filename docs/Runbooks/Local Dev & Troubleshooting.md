---
title: Local Dev & Troubleshooting
type: runbook
status: active
area: Operations
api_prefix: N/A
tags:
  - runbook
  - devops
---

# Local Dev & Troubleshooting

> [!tip] Quick Start
> Run `npm run dev` from the repository root to start **API (`:4000`)**, **BullMQ Workers**, and **Web (`:3000`)** concurrently.

## Services & Ports

| Service | Port | Command | Notes |
| :--- | :--- | :--- | :--- |
| Web (`apps/web`) | `3000` | `npm run dev:web` | Next.js 15 App Router |
| API (`apps/api`) | `4000` | `npm run dev:api` | Express + Socket.IO + Baileys sockets |
| Workers | — | `npm run worker` | BullMQ consumers (`campaign-send`, `pdf-generate`, `pdf-deliver`) |
| PostgreSQL 16 | `5432` | System service | Primary multi-tenant DB (`ai_powered_social_hub`) |
| Redis | `6379` | Optional | BullMQ queues & idempotency; falls back to in-process async in dev |

## Seeded Dev Credentials

- **Super Admin** (`/admin/login`): `superadmin@socialhub.local` / `Admin@12345`
- **Client Admin** (`/login`): `admin@election-demo.local` / `Client@12345`

## Common Issues

1. **`EADDRINUSE` on `:3000` or `:4000`** — Stop existing Node dev processes before restarting `npm run dev`.
2. **Next.js `/campaigns` or `/whatsapp` 500 after `next build`** — Restart `dev:web` so the dev server reloads `.next` manifests.
3. **Workers vs Baileys sockets** — Live Baileys sockets live in `apps/api/src/server.js`. Workers proxy sends via `/internal/whatsapp/*` (see [[Modules/WhatsApp & Baileys]]).
