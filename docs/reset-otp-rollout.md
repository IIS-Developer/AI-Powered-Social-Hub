# One-Time Reset Link + OTP Rollout Runbook

**Migration:** `014_reset_otp_no_timer.sql`  
**Branch:** `feat/reset-otp-no-timer`

---

## 1. Deploy API & Run Migration

1. Deploy `apps/api` first (backwards-compatible with `?token=` links; returns `400 OTP_REQUIRED` for legacy `/reset-password` POSTs when `RESET_OTP_REQUIRED=true`).
2. Run migration `014_reset_otp_no_timer.sql` against Supabase Session Pooler (`:5432`) with `ALLOW_REMOTE_DB_WRITE=1`:

```powershell
$env:ALLOW_REMOTE_DB_WRITE="1"
$env:DATABASE_URL="<supabase-session-pooler-url>"
npm run db:migrate --workspace=apps/api
npm run db:verify --workspace=apps/api
```

---

## 2. Configure Email OTP (`EMAIL_DRIVER=gmail_api`)

Because Render free web services and some serverless hosts block outbound SMTP ports `465` and `587`, the `gmail_api` driver uses HTTPS (`oauth2.googleapis.com` + `gmail.googleapis.com`) with zero extra dependencies:

1. Create a **dedicated Gmail account** for transactional OTPs (consumer Gmail accounts have a ~500 recipients/day limit).
2. In Google Cloud Console, enable the **Gmail API** and create an **OAuth 2.0 Client ID** (Web application).
3. Under **OAuth consent screen**, publish the app to **Production** status (apps left in **Testing** status can have refresh tokens expire after 7 days; verify in Google's current OAuth documentation).
4. Obtain a `refresh_token` with scope `https://www.googleapis.com/auth/gmail.send` (e.g. via OAuth Playground using your own Client ID/Secret).
5. Set in Vercel / API env:
   - `EMAIL_DRIVER=gmail_api`
   - `GMAIL_CLIENT_ID=...`
   - `GMAIL_CLIENT_SECRET=...`
   - `GMAIL_REFRESH_TOKEN=...`
   - `GMAIL_SENDER=your-dedicated-sender@gmail.com`
   - Optional policy overrides: `RESET_LINK_MAX_AGE_DAYS=0`, `RESET_OTP_REQUIRED=true`, `OTP_TTL_SECONDS=300`, `OTP_MAX_ATTEMPTS=5`, `OTP_RESEND_COOLDOWN_SECONDS=60`, `LINK_MAX_FAILED_OTP_ATTEMPTS=10`.

---

## 3. Deploy Web App & Live Verification Checklist

- [ ] **WhatsApp OTP:** Request reset, open `#token=` link, enter new password, choose WhatsApp, enter 6-digit OTP, confirm sign-in works and old sessions are signed out.
- [ ] **Email OTP:** With WhatsApp disconnected, open link, confirm `WHATSAPP_UNAVAILABLE` notice and Email preselected, receive 6-digit code via Gmail API, confirm reset succeeds.
- [ ] **Used Link:** Re-open the same link (or click browser Back) and confirm `"This link has already been used to change the password."` with **Request a new link**.
- [ ] **Superseded Link:** Request a second link, open the first link, and confirm `"A newer reset link was sent. Please use the latest link."`.
- [ ] **Locked Link:** Enter 10 wrong OTPs across attempts and confirm `LINK_LOCKED`.
- [ ] **Audit Logs:** Confirm `PASSWORD_RESET_REQUESTED`, `RESET_LINK_VIEWED`, `RESET_OTP_SENT`, `PASSWORD_RESET_COMPLETED`, and `PASSWORD_CHANGED` are recorded without tokens, OTPs, phones, or emails.

---

## 4. Manual Rollback SQL (Do Not Auto-Execute)

```sql
BEGIN;
DROP TABLE IF EXISTS password_reset_otps;
ALTER TABLE password_reset_tokens
  DROP COLUMN IF EXISTS last_otp_sent_at,
  DROP COLUMN IF EXISTS failed_otp_attempts,
  DROP COLUMN IF EXISTS locked_at,
  DROP COLUMN IF EXISTS superseded_at;
DELETE FROM schema_migrations WHERE filename = '014_reset_otp_no_timer.sql';
COMMIT;
```
