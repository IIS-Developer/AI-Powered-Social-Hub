# Step-Up Authentication (Send Verification) — Rollout & Manual Test Checklist

## Overview
Step-Up Send Verification requires a logged-in user (`super_admin`, `client_admin`, or `client_staff`) to re-enter their email and password before any WhatsApp campaign or personalized PDF delivery is queued.

- **Feature flag:** `REQUIRE_SEND_VERIFICATION` (default `false`)
- **Optional signing secret:** `SEND_VERIFY_SECRET` (defaults to HMAC-SHA256 of `social-hub:send-verify:v1` keyed with `JWT_ACCESS_SECRET`)
- **Migration:** `apps/api/src/database/migrations/008_send_verification_tokens.sql`

---

## Rollout Steps (Manual Production Deployment)
1. Merge `feat/step-up-send-verification` into `main` and push (Vercel and Render auto-deploy with `REQUIRE_SEND_VERIFICATION=false`).
2. Run migration `008_send_verification_tokens.sql` against Supabase using the Session Pooler (port `5432`) with `ALLOW_REMOTE_DB_WRITE=1`:
   ```bash
   ALLOW_REMOTE_DB_WRITE=1 npm run db:migrate --workspace=apps/api
   npm run db:verify --workspace=apps/api
   ```
3. Confirm `POST /api/v1/auth/verify-send-credentials` and the `x-send-verify-token` header on guarded send routes in Swagger (`/api-docs` on the Render URL).
4. In the Render service's **Environment** tab, add `REQUIRE_SEND_VERIFICATION=true` and save (Render redeploys automatically; the Vercel frontend needs no env change because it reads `requireSendVerification` from `GET /api/v1/auth/me`).
5. On Render Free, allow for the cold start and verify that WhatsApp senders show as connected before testing a send.

---

## Manual Verification Checklist

### A. Flag Off (`REQUIRE_SEND_VERIFICATION=false`)
- [ ] Sending a campaign, sending from Excel, retrying/resuming/rescheduling a campaign, and sending PDFs from Template Studio all proceed immediately without showing the verification modal.

### B. Flag On (`REQUIRE_SEND_VERIFICATION=true`)
Test as each role (`super_admin`, `client_admin`, and `client_staff` with send permissions):
- [ ] **Campaigns — Send / Retry / Resume / Reschedule:** Clicking each action opens the "Confirm Your Identity Before Sending" modal, prefilled with the user's email and focused on the password input.
- [ ] **Campaigns — From Excel (Send Now & Schedule):** Opens the verification modal (only after checking that the WhatsApp sender is connected).
- [ ] **Template Studio — Send All via WhatsApp (Immediate & Scheduled):** If WhatsApp is disconnected, `WhatsappQrConnectModal` opens first; once connected, the verification modal opens.
- [ ] **Cancel:** Clicking Cancel aborts the send and does not call the send endpoint.
- [ ] **Wrong Password / Email:** Modal stays open, email stays filled, password clears, inline error appears in the reserved slot without layout shift, and no global toast or `client-errors` report is triggered.
- [ ] **Rate Limit Lockout:** After 5 wrong password attempts in 15 minutes, the 6th attempt returns `429 TOO_MANY_ATTEMPTS` and displays the `Retry-After` countdown timer.
- [ ] **Non-Send Actions Never Prompt:** `pause`, `cancel`, `preview`, draft Excel save (`sendNow: false`), PDF generation, and all `GET` endpoints work without verification.
- [ ] **Direct API / Swagger / Postman:** Calling `POST /api/v1/campaigns/:id/send` or `POST /api/v1/pdf/delivery/send` without `x-send-verify-token` returns `403 SEND_VERIFY_TOKEN_REQUIRED` (never `401`). Reusing a consumed token returns `403 SEND_VERIFY_TOKEN_INVALID`.
