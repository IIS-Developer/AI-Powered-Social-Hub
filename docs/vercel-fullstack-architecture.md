# Full-Stack Vercel Architecture (Fluid Compute + Services)

This document explains how **AI Powered Social Hub** (`apps/web` + `apps/api`) runs **100% on Vercel** using **Vercel Services** and **Fluid Compute** (no Render, no Daemons).

---

## 1. Request & WebSocket Routing (`vercel.json`)

The root [`vercel.json`](../vercel.json) defines two services and one unified route table with `"fluid": true`:

| Route Pattern | Target Service | What It Serves |
| :--- | :--- | :--- |
| `/api/v1/(.*)` | `backend` (`apps/api/src/server.js`) | Express 4 REST API |
| `/api-docs(.*)` | `backend` (`apps/api/src/server.js`) | Swagger UI & OpenAPI JSON |
| `/socket.io/(.*)` | `backend` (`apps/api/src/server.js`) | Socket.IO WebSocket upgrades |
| `/(.*)` | `frontend` (`apps/web`) | Next.js 15 App Router |

When `INTERNAL_API_BASE_URL` is unset on Vercel, [`apps/web/next.config.mjs`](../apps/web/next.config.mjs) skips the local `127.0.0.1:4000` rewrite so top-level `vercel.json` routing handles `/api/v1/*` directly.

---

## 2. Express + Socket.IO on Fluid Compute

- **[`apps/api/src/server.js`](../apps/api/src/server.js):**
  - Exports `httpServer` as `default` (`export default httpServer`) when `process.env.VERCEL` is set, instead of binding a TCP port with `httpServer.listen()`.
  - Attaches Socket.IO (`initSocketServer(httpServer)`) to the same `http.Server`.
  - Automatically allows `VERCEL_URL`, `VERCEL_BRANCH_URL`, and `VERCEL_PROJECT_PRODUCTION_URL` in [`apps/api/src/app.js`](../apps/api/src/app.js) CORS checks so preview deployments work cleanly.
- **[`apps/web/src/services/socketClient.js`](../apps/web/src/services/socketClient.js):**
  - Connects to same-origin `window.location.origin` when deployed on Vercel.
  - Uses `transports: ['websocket']` on Vercel/HTTPS origins (required by Vercel Fluid Compute WebSockets — HTTP long-polling is skipped).
  - While a dashboard tab is open, the WebSocket connection stays pinned to the Fluid Compute instance; **Active CPU only accrues while processing events**, not while the socket sits idle.

---

## 3. BullMQ Workers & Baileys 9-Hour Session Model

- **Embedded BullMQ Workers:** On Vercel (`VERCEL=1`), `startEmbeddedBullWorkers()` starts in-process BullMQ workers (`campaign-send`, `pdf-generate`, `pdf-deliver`) unless `EMBED_WORKERS=false`.
- **Fallback When Redis Is Unavailable:** `enqueueJob()` in `apps/api/src/queues/queueFactory.js` automatically falls back to asynchronous in-process execution when Redis is unreachable.
- **9-Hour WhatsApp Active Window:**
  - Baileys auth credentials live encrypted in PostgreSQL (`whatsapp_sessions`).
  - Accounts stay `connected` for the 9-hour window until manual WhatsApp logout, user Sign Out, or 9 hours elapse.
  - While a user keeps the website open (Socket.IO WebSocket active), the Fluid Compute instance remains warm; when all tabs close and no requests are active, Fluid Compute scales to zero (and reconnects from PostgreSQL auth state on the next login/request).
- **Temp File Storage:** `apps/api/src/config/env.js` already writes temporary files under `os.tmpdir()/socialhub-storage` when `VERCEL` is set.

---

## 4. Environment Variables Required in Vercel Project Settings

Set these in **Vercel Project → Settings → Environment Variables** (no `INTERNAL_API_BASE_URL` or `NEXT_PUBLIC_API_BASE_URL` needed for same-origin Vercel Services):

- `NODE_ENV=production`
- `DATABASE_URL` (Supabase/Neon PostgreSQL Session Pooler URI)
- `REDIS_URL` (Upstash Redis `rediss://...` URI)
- `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- Optional: `REQUIRE_SEND_VERIFICATION=false` (set `true` after running `008` & `009` migrations)

> **Note:** On **Vercel Hobby**, Fluid Compute includes **4 hours/month** of `Fluid Active CPU` and **300s** max function duration (**800s** on Pro). If your traffic exceeds 4 Active CPU hours/month, upgrade the Vercel team to Pro/usage-based billing.
