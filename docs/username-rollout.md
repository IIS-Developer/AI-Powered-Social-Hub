# Username & Forgot-Password Rollout Runbook

**Migration:** `013_client_users_username.sql`  
**Branch:** `feat/usernames-forgot-password`

---

## 1. Pre-Deploy Backup

1. Sign in as **Super Admin** and open **Settings → Data & Backup**.
2. Click **Create Backup** to generate and download a fresh encrypted `.shbak` archive before running any remote DDL.
3. Confirm the backup job finishes with `completed` status.

---

## 2. Run Migration Against Supabase (Session Pooler)

Run the migration manually using the Supabase Session Pooler connection string with `ALLOW_REMOTE_DB_WRITE=1`:

```powershell
$env:ALLOW_REMOTE_DB_WRITE="1"
npm run db:migrate --workspace=apps/api
npm run db:verify --workspace=apps/api
```

### Read-Only Verification Queries

Run these read-only queries in the Supabase SQL Editor (or `psql`) immediately after `db:migrate`:

```sql
-- 1. Confirm migration 013 is recorded
SELECT filename, applied_at
FROM schema_migrations
WHERE filename LIKE '013_%';

-- 2. Confirm total rows, zero NULLs, and zero empty usernames
SELECT
  COUNT(*)::int AS total_users,
  COUNT(*) FILTER (WHERE username IS NULL OR username = '')::int AS missing_usernames
FROM client_users;

-- 3. Confirm zero case-insensitive duplicates across ALL rows (active + deactivated)
SELECT LOWER(username) AS normalized_username, COUNT(*)::int AS row_count
FROM client_users
GROUP BY LOWER(username)
HAVING COUNT(*) > 1;

-- 4. Confirm NOT NULL, CHECK constraint, and unique functional index exist
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'client_users'::regclass
  AND conname = 'chk_client_users_username_format';

SELECT indexname, indexdef
FROM pg_indexes
WHERE tablename = 'client_users'
  AND indexname = 'idx_client_users_username_unique';
```

Expected results:
- `missing_usernames = 0`
- Duplicate query returns `0` rows
- `chk_client_users_username_format` and `idx_client_users_username_unique` are present

---

## 3. Deploy API & Web Together

1. Merge `feat/usernames-forgot-password` into `main` (or deploy both Vercel projects together).
2. Because `apps/api` and `apps/web` auto-deploy separately from `main`, there may be a brief window (30–90 seconds) where an older web bundle submits `{ email, mobile }` to `POST /api/v1/auth/forgot-password` on the new API.
3. During that window, the strict Zod schema on `POST /api/v1/auth/forgot-password` rejects unknown keys (`mobile`, `phone`) with a generic **HTTP 400** (`VALIDATION_ERROR`), without touching the database or leaking account state. Once the web deployment finishes, refreshing the browser loads the Email + Username modal.

---

## 4. Post-Deploy Live Verification Checklist

- [ ] **Super Admin:** Create a new workspace + Client Admin with a username; confirm Welcome Kit displays and copies `Admin Username`.
- [ ] **Super Admin:** Test **Assign Client Admin** with a username; confirm duplicate username across workspaces returns `409 USERNAME_TAKEN`.
- [ ] **Client Admin:** Open `/users`, verify the **Username** column, create a staff member (auto-suggested from email + availability hint), and edit a staff member's username (confirm audit log records `oldUsername` and `newUsername` without revoking sessions).
- [ ] **Client Staff:** Confirm staff cannot edit their own username (`403`).
- [ ] **Forgot Password (Connected WhatsApp):** On `/login` or `/shop/[slug]`, click **Forgot password?**, submit Email + Username, and confirm the reset link arrives on the user's DB-registered WhatsApp number.
- [ ] **Forgot Password (Offline Queue):** Disconnect WhatsApp, submit Email + Username, reconnect via QR scan, and confirm the queued reset link flushes automatically.
- [ ] **Login:** Confirm login still uses **Email + Workspace Code** (not username).

---

## 5. Rollback SQL (Manual Only — Do Not Auto-Execute)

If you must roll back `013_client_users_username.sql` after reverting application code:

```sql
BEGIN;
DROP INDEX IF EXISTS idx_client_users_username_unique;
ALTER TABLE client_users DROP CONSTRAINT IF EXISTS chk_client_users_username_format;
ALTER TABLE client_users DROP COLUMN IF EXISTS username;
DELETE FROM schema_migrations WHERE filename = '013_client_users_username.sql';
COMMIT;
```
