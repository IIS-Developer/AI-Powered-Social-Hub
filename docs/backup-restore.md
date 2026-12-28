# Database Backup & Restore (Super Admin Only)

## Safety Model
- **Logical, Application-Level Backup:** Exports business tables via keyset-paginated (`WHERE id > $1 ORDER BY id ASC`) reads into `NDJSON` files inside a `JSZip` archive, avoiding `pg_dump` version/binary mismatches on Render.
- **AES-256-GCM Encryption:** Every `.shbak` archive is encrypted with `BACKUP_ENCRYPTION_KEY` or an admin-entered passphrase.
- **Excluded Transient Tables:** `user_devices`, `send_verification_tokens`, `schema_migrations`, and `db_backup_jobs` are excluded so stale sessions and one-time tokens are never resurrected.
- **Cloudinary Assets:** PDFs and images stored on Cloudinary are **not** included in database backups.
- **WhatsApp Session Encryption:** `whatsapp_sessions` credentials remain encrypted with `ENCRYPTION_KEY`; restoring onto another environment requires the same `ENCRYPTION_KEY`.
- **Two-Step Restore (OFF by default):**
  1. `POST /api/v1/admin/backup/restore/validate` decrypts, verifies `manifest.json` + per-table SHA-256 checksums, enforces an exact `schema_migrations` match (`409 MIGRATION_MISMATCH`), and previews row counts without modifying data.
  2. `POST /api/v1/admin/backup/restore/execute` requires `BACKUP_RESTORE_ENABLED=true`, Super Admin password confirmation, and typing `RESTORE`. It creates a **mandatory pre-restore safety backup** first, enters maintenance mode (`503 MAINTENANCE` on writes), replaces tables in a single PostgreSQL transaction, resets identity/serial sequences, invalidates auth caches, and exits maintenance mode. All users must sign in again after restore.

## Environment Variables
| Variable | Default | Description |
| :--- | :--- | :--- |
| `BACKUP_ENABLED` | `true` | Enables encrypted logical backups for Super Admin |
| `BACKUP_RESTORE_ENABLED` | `false` | Must be explicitly set to `true` on the server to allow restores |
| `BACKUP_ENCRYPTION_KEY` | `""` | Server-side AES-256-GCM key (optional if admin enters a passphrase) |
| `BACKUP_MAX_MB` | `100` | Maximum allowed backup/upload archive size in MB |

## Render Free Tier Memory Note
Keyset pagination reads 500 rows at a time and writes the final encrypted archive to `os.tmpdir()`, deleting it after download. Keep `BACKUP_MAX_MB` conservative (default `100`) on 512 MB Render instances.

## Manual Disaster-Recovery Procedure
1. Ensure the target database has run all migrations up to the exact `latestMigration` recorded in the backup (`ALLOW_REMOTE_DB_WRITE=1 npm run db:migrate --workspace=apps/api`).
2. Temporarily set `BACKUP_RESTORE_ENABLED=true` on the API service.
3. Sign in as Super Admin -> **Clients & Releases -> Data & Backup**.
4. Upload the `.shbak` file, enter the passphrase (if used), and click **Step 1: Validate & Preview**.
5. Confirm row counts, click **Step 2: Confirm Restore**, download the automatic pre-restore safety backup, and wait for completion.
6. Set `BACKUP_RESTORE_ENABLED=false` again after recovery.
