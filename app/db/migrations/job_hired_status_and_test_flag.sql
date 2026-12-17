-- Hired status + test-job flag (2026-12-17, Benoit meeting follow-up).
--
-- review_status gains a 'hired' value (draft | pending_review | approved |
-- rejected | active | closed | hired). It is a VARCHAR with no CHECK
-- constraint (plan42_01), so no DDL is needed for the new value itself;
-- this comment is the record. Hired = the role was filled, distinct from
-- closed (company ended the search without a hire through GoodHive).
-- Both are terminal: published = false, no applications, but the job stays
-- visible publicly with a closed/filled badge.
--
-- is_test marks internal/test jobs. Admin toggles it on the admin job page;
-- test jobs are excluded from the public listing and 404 on the public
-- detail page. Nothing is backfilled: existing jobs default to false and
-- an admin marks the known test jobs by hand.
ALTER TABLE goodhive.job_offers
  ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_job_offers_is_test
  ON goodhive.job_offers(is_test);
