-- Global unique usernames on client_users (case-insensitive, covering all rows)
ALTER TABLE client_users
  ADD COLUMN IF NOT EXISTS username VARCHAR(30);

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
  PERFORM pg_advisory_xact_lock(918273645);

  FOR rec IN
    SELECT id, email
    FROM client_users
    WHERE username IS NULL
    ORDER BY id ASC
  LOOP
    local_part := lower(split_part(coalesce(rec.email, ''), '@', 1));
    base := regexp_replace(local_part, '[^a-z0-9._-]+', '.', 'g');
    base := regexp_replace(base, '[._-]{2,}', '.', 'g');
    base := regexp_replace(base, '^[._-]+|[._-]+$', '', 'g');

    IF length(base) > 30 THEN
      base := regexp_replace(left(base, 30), '[._-]+$', '', 'g');
    END IF;
    IF base = '' THEN
      base := 'user';
    END IF;
    WHILE length(base) < 3 LOOP
      base := base || '0';
    END LOOP;
    IF base = ANY(reserved_words) THEN
      base := left(base, 29) || '1';
    END IF;

    candidate := base;
    suffix := 2;
    WHILE EXISTS (
      SELECT 1 FROM client_users WHERE LOWER(username) = LOWER(candidate)
    ) LOOP
      suffix_txt := suffix::text;
      trimmed_base := regexp_replace(left(base, 30 - length(suffix_txt)), '[._-]+$', '', 'g');
      IF trimmed_base = '' THEN
        trimmed_base := 'u';
      END IF;
      candidate := trimmed_base || suffix_txt;
      suffix := suffix + 1;
    END LOOP;

    UPDATE client_users
    SET username = candidate
    WHERE id = rec.id;
  END LOOP;
END $$;

ALTER TABLE client_users
  ALTER COLUMN username SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_client_users_username_format'
  ) THEN
    ALTER TABLE client_users
      ADD CONSTRAINT chk_client_users_username_format CHECK (
        username ~ '^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$'
        AND username !~ '[._-]{2}'
        AND username NOT IN (
          'admin', 'superadmin', 'root', 'support', 'system',
          'api', 'login', 'settings', 'null', 'undefined', 'socialhub'
        )
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_client_users_username_unique
  ON client_users (LOWER(username));
