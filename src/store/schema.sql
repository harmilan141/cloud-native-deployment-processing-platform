-- One row per uploaded file. "summary" holds the computed result (hourly
-- totals, peak hour); "history" holds every status change, so the jobs page
-- can draw Queued -> Processing -> Retrying -> Processing -> Completed.
CREATE TABLE IF NOT EXISTS jobs (
  id               uuid PRIMARY KEY,
  file_name        text        NOT NULL,
  input_key        text        NOT NULL,
  output_key       text,
  simulate_failure boolean     NOT NULL DEFAULT false,
  status           text        NOT NULL
                   CHECK (status IN ('QUEUED', 'PROCESSING', 'RETRYING', 'COMPLETED', 'FAILED')),
  attempts         integer     NOT NULL DEFAULT 0,
  worker_name      text,
  error            text,
  summary          jsonb,
  history          jsonb       NOT NULL DEFAULT '[]'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS jobs_created_at_idx ON jobs (created_at DESC);
