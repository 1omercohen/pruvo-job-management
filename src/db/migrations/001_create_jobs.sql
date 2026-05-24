-- Extension for UUID generation (available in PostgreSQL 13+)
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS jobs (
  id                    UUID          PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Optional client-supplied key; unique constraint prevents duplicate submissions
  idempotency_key       TEXT          UNIQUE,

  -- Discriminator for the processor registry
  type                  TEXT          NOT NULL,

  -- Lifecycle state machine: pending → processing → completed | failed
  status                TEXT          NOT NULL DEFAULT 'pending',

  -- Flexible input; validated by the processor at execution time
  payload               JSONB         NOT NULL DEFAULT '{}',

  -- Processor output on success
  result                JSONB,

  -- Last error message; overwritten on each attempt
  error_message         TEXT,

  -- Retry tracking
  retry_count           INT           NOT NULL DEFAULT 0,
  max_retries           INT           NOT NULL DEFAULT 3,

  -- NULL means "process immediately"; set to future timestamp for delayed retry
  next_retry_at         TIMESTAMPTZ,

  -- Set when a worker claims the job; used by the stuck-job recovery sweep
  processing_started_at TIMESTAMPTZ,

  created_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- Primary queue poll index: only covers pending rows (partial), ordered by scheduled time
CREATE INDEX IF NOT EXISTS idx_jobs_queue
  ON jobs (next_retry_at ASC NULLS FIRST)
  WHERE status = 'pending';

-- Stuck-job sweep index: only covers processing rows
CREATE INDEX IF NOT EXISTS idx_jobs_processing_timeout
  ON jobs (processing_started_at ASC)
  WHERE status = 'processing';

-- Auto-update updated_at on every row modification
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS jobs_set_updated_at ON jobs;
CREATE TRIGGER jobs_set_updated_at
  BEFORE UPDATE ON jobs
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();
