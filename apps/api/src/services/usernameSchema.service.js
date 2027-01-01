import { query, withTransaction } from '../config/db.js';

let usernameSchemaPromise = null;

/**
 * Guarded, once-per-process idempotent check that ensures client_users.username
 * and idx_client_users_username_unique exist when booting on serverless before
 * manual migration. Migration 013_client_users_username.sql is the source of truth.
 */
export async function ensureUsernameSchema() {
  if (!usernameSchemaPromise) {
    usernameSchemaPromise = (async () => {
      const checkRes = await query(
        `SELECT
           EXISTS (
             SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'client_users' AND column_name = 'username'
           ) AS has_col,
           EXISTS (
             SELECT 1 FROM pg_indexes
             WHERE schemaname = 'public' AND tablename = 'client_users' AND indexname = 'idx_client_users_username_unique'
           ) AS has_idx`
      );
      const row = checkRes.rows[0];
      if (row?.has_col && row?.has_idx) return;

      await withTransaction(async (tx) => {
        await tx.query(`SELECT pg_advisory_xact_lock(918273645)`);
        await tx.query(`ALTER TABLE client_users ADD COLUMN IF NOT EXISTS username VARCHAR(30)`);
        await tx.query(`
          DO $$
          DECLARE
            rec RECORD;
            local_part TEXT;
            base TEXT;
            candidate TEXT;
            suffix INT;
            suffix_txt TEXT;
            trimmed_base TEXT;
            reserved_words TEXT[] := ARRAY[
              'admin', 'superadmin', 'root', 'support', 'system',
              'api', 'login', 'settings', 'null', 'undefined', 'socialhub'
            ];
          BEGIN
            FOR rec IN SELECT id, email FROM client_users WHERE username IS NULL ORDER BY id ASC LOOP
              local_part := lower(split_part(coalesce(rec.email, ''), '@', 1));
              base := regexp_replace(local_part, '[^a-z0-9._-]+', '.', 'g');
              base := regexp_replace(base, '[._-]{2,}', '.', 'g');
              base := regexp_replace(base, '^[._-]+|[._-]+$', '', 'g');
              IF length(base) > 30 THEN
                base := regexp_replace(left(base, 30), '[._-]+$', '', 'g');
              END IF;
              IF base = '' THEN base := 'user'; END IF;
              WHILE length(base) < 3 LOOP base := base || '0'; END LOOP;
              IF base = ANY(reserved_words) THEN base := left(base, 29) || '1'; END IF;
              candidate := base;
              suffix := 2;
              WHILE EXISTS (SELECT 1 FROM client_users WHERE LOWER(username) = LOWER(candidate)) LOOP
                suffix_txt := suffix::text;
                trimmed_base := regexp_replace(left(base, 30 - length(suffix_txt)), '[._-]+$', '', 'g');
                IF trimmed_base = '' THEN trimmed_base := 'u'; END IF;
                candidate := trimmed_base || suffix_txt;
                suffix := suffix + 1;
              END LOOP;
              UPDATE client_users SET username = candidate WHERE id = rec.id;
            END LOOP;
          END $$
        `);
        await tx.query(`ALTER TABLE client_users ALTER COLUMN username SET NOT NULL`);
        await tx.query(`
          CREATE UNIQUE INDEX IF NOT EXISTS idx_client_users_username_unique
            ON client_users (LOWER(username))
        `);
      });
    })().catch((err) => {
      usernameSchemaPromise = null;
      throw err;
    });
  }
  return usernameSchemaPromise;
}
