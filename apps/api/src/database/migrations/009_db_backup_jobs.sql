-- Phase 6: Super Admin encrypted logical database backup & restore job tracking
CREATE TABLE IF NOT EXISTS db_backup_jobs (
  id BIGSERIAL PRIMARY KEY,
  job_type VARCHAR(20) NOT NULL CHECK (job_type IN ('backup', 'restore')),
  status VARCHAR(20) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  progress INTEGER NOT NULL DEFAULT 0,
  stage VARCHAR(120) NULL,
  size_bytes BIGINT NULL,
  checksum_sha256 VARCHAR(64) NULL,
  latest_migration VARCHAR(120) NULL,
  row_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT NULL,
  created_by BIGINT NULL REFERENCES system_admins(id),
  started_at TIMESTAMPTZ NULL,
  finished_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_db_backup_jobs_created_at ON db_backup_jobs (created_at DESC);
