// Job records kept in memory: for running on a laptop and for tests.
// Same methods as postgres.js. Everything is lost when the process stops.
import { STATUS, FINISHED } from "./status.js";

const copy = (job) => (job ? structuredClone(job) : null);

export function createMemoryStore() {
  const jobs = new Map();

  function update(id, changes, historyEntry) {
    const job = jobs.get(id);
    if (!job) return null;
    const now = new Date().toISOString();
    Object.assign(job, changes, { updatedAt: now });
    if (historyEntry) job.history.push({ ...historyEntry, at: now });
    return copy(job);
  }

  return {
    kind: "memory",
    async init() {},
    async close() {},
    async ping() {},

    async createJob({ id, fileName, inputKey, simulateFailure }) {
      const now = new Date().toISOString();
      const job = {
        id,
        fileName,
        inputKey,
        outputKey: null,
        simulateFailure: Boolean(simulateFailure),
        status: STATUS.QUEUED,
        attempts: 0,
        workerName: null,
        error: null,
        summary: null,
        history: [{ status: STATUS.QUEUED, at: now }],
        createdAt: now,
        updatedAt: now,
      };
      jobs.set(id, job);
      return copy(job);
    },

    async getJob(id) {
      return copy(jobs.get(id));
    },

    async listJobs(limit = 50) {
      return [...jobs.values()]
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, limit)
        .map(copy);
    },

    // Called when a worker picks the job up. Returns null when the job is
    // already finished (a duplicate SQS delivery) or does not exist.
    async startAttempt(id, workerName) {
      const job = jobs.get(id);
      if (!job || FINISHED.includes(job.status)) return null;
      const attempts = job.attempts + 1;
      return update(
        id,
        { status: STATUS.PROCESSING, attempts, workerName, error: null },
        { status: STATUS.PROCESSING, attempt: attempts, worker: workerName },
      );
    },

    async markRetrying(id, error) {
      const attempt = jobs.get(id)?.attempts;
      return update(id, { status: STATUS.RETRYING, error }, { status: STATUS.RETRYING, attempt, note: error });
    },

    async markCompleted(id, { summary, outputKey }) {
      const attempt = jobs.get(id)?.attempts;
      return update(
        id,
        { status: STATUS.COMPLETED, summary, outputKey, error: null },
        { status: STATUS.COMPLETED, attempt },
      );
    },

    async markFailed(id, error) {
      const attempt = jobs.get(id)?.attempts;
      return update(id, { status: STATUS.FAILED, error }, { status: STATUS.FAILED, attempt, note: error });
    },
  };
}
