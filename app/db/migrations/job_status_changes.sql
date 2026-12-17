-- Job status-change log: one row per lifecycle transition of a job offer.
-- Written by lib/jobs/status-changes.ts from every route that changes a
-- job's status, so the admin UI can show when a job was opened, submitted,
-- approved, activated, closed or deleted (the Merkl job was closed by the
-- client on 2026-12-14 with no notification and no visible trace).
--
-- Deliberately NO foreign key to job_offers: the log must survive job
-- deletion. job_title/company_name are snapshots for the same reason.
-- from_status/to_status hold review_status values
-- (draft | pending_review | approved | rejected | active | closed),
-- plus the terminal event 'deleted' and the legacy publish toggles
-- 'published' | 'unpublished'.

CREATE TABLE IF NOT EXISTS goodhive.job_status_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL,
  job_title TEXT,
  company_name TEXT,
  from_status VARCHAR(32),
  to_status VARCHAR(32) NOT NULL,
  actor_user_id UUID,
  actor_role VARCHAR(16) NOT NULL DEFAULT 'system',
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_job_status_changes_job_id
  ON goodhive.job_status_changes(job_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_job_status_changes_created_at
  ON goodhive.job_status_changes(created_at DESC);
