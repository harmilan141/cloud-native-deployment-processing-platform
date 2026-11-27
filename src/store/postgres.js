// Job records in PostgreSQL. Each status change is a single UPDATE, and
// startAttempt only succeeds if nobody else changed the job in between, so
// two workers can never both claim the same attempt.
import { readFile } from "node:fs/promises";
import pg from "pg";

const SCHEMA = new URL("./schema.sql", import.meta.url);

function toJob(row) {
  if (!row) return null;
  return {
    id: row.id,
    fileName: row.file_name,
    inputKey: row.input_key,
    outputKey: row.output_key,
    simulateFailure: row.simulate_failure,
    status: row.status,
    attempts: row.attempts,
    workerName: row.worker_name,
    error: row.error,
    summary: row.summary,
    history: row.history ?? [],
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

// The history column holds the whole list of steps. Each change writes the
// list again with one more step at the end. (Only one worker holds a job at a
// time, because SQS hides the message from the others.)
const withStep = (history, fields) => JSON.stringify([...history, { ...fields, at: new Date().toISOString() }]);

// `pool` can be passed in by tests; otherwise one is made from the URL.
export function createPostgresStore({ databaseUrl, pool } = {}) {
  const db = pool ?? new pg.Pool({ connectionString: databaseUrl, max: 5 });

  async function one(sql, params) {
    const result = await db.query(sql, params);
    return toJob(result.rows[0]);
  }

  const getJob = (id) => one("SELECT * FROM jobs WHERE id = $1", [id]);

  async function setStatus(id, status, { error = null, summary, outputKey } = {}) {
    const current = await getJob(id);
    if (!current) return null;
    const history = withStep(current.history, { status, attempt: current.attempts, ...(error ? { note: error } : {}) });
    return one(
      `UPDATE jobs
          SET status = $2, error = $3,
              summary = COALESCE($4::jsonb, summary), output_key = COALESCE($5, output_key),
              updated_at = now(), history = $6::jsonb
        WHERE id = $1
        RETURNING *`,
      [id, status, error, summary ? JSON.stringify(summary) : null, outputKey ?? null, history],
    );
  }

  return {
    kind: "postgres",

    async init() {
      await db.query(await readFile(SCHEMA, "utf8"));
    },

    async close() {
      await db.end();
    },

    async ping() {
      await db.query("SELECT 1");
    },

    createJob({ id, fileName, inputKey, simulateFailure }) {
      return one(
        `INSERT INTO jobs (id, file_name, input_key, simulate_failure, status, history)
         VALUES ($1, $2, $3, $4, 'QUEUED', $5::jsonb)
         RETURNING *`,
        [id, fileName, inputKey, Boolean(simulateFailure), withStep([], { status: "QUEUED" })],
      );
    },

    getJob,

    async listJobs(limit = 50) {
      const result = await db.query("SELECT * FROM jobs ORDER BY created_at DESC LIMIT $1", [limit]);
      return result.rows.map(toJob);
    },

    // Picks the job up for one attempt. Returns null when it is already
    // finished (a duplicate SQS delivery), does not exist, or another worker
    // claimed it a moment earlier.
    async startAttempt(id, workerName) {
      const current = await getJob(id);
      if (!current) return null;
      const attempt = current.attempts + 1;
      return one(
        `UPDATE jobs
            SET attempts = $4, status = 'PROCESSING', worker_name = $2, error = NULL,
                updated_at = now(), history = $3::jsonb
          WHERE id = $1 AND attempts = $5 AND status NOT IN ('COMPLETED', 'FAILED')
          RETURNING *`,
        [
          id,
          workerName,
          withStep(current.history, { status: "PROCESSING", attempt, worker: workerName }),
          attempt,
          current.attempts,
        ],
      );
    },

    markRetrying: (id, error) => setStatus(id, "RETRYING", { error }),
    markCompleted: (id, { summary, outputKey }) => setStatus(id, "COMPLETED", { summary, outputKey }),
    markFailed: (id, error) => setStatus(id, "FAILED", { error }),
  };
}
