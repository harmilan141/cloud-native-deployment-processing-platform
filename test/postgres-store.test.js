// Runs the real PostgreSQL store code against pg-mem, an in-memory Postgres,
// so no database server is needed for tests.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, test } from "node:test";
import { newDb } from "pg-mem";
import { createPostgresStore } from "../src/store/postgres.js";

let store;

before(async () => {
  const db = newDb({ noAstCoverageCheck: true });
  const { Pool } = db.adapters.createPg();
  store = createPostgresStore({ pool: new Pool() });
  await store.init();
  await store.init(); // running the schema twice is safe
});

test("a job goes QUEUED -> PROCESSING -> RETRYING -> PROCESSING -> COMPLETED", async () => {
  const id = randomUUID();
  const created = await store.createJob({ id, fileName: "a.csv", inputKey: `input/${id}.csv`, simulateFailure: true });
  assert.equal(created.status, "QUEUED");
  assert.equal(created.simulateFailure, true);

  const first = await store.startAttempt(id, "worker-1");
  assert.equal(first.attempts, 1);
  await store.markRetrying(id, "simulated");

  const second = await store.startAttempt(id, "worker-2");
  assert.equal(second.attempts, 2);
  assert.equal(second.error, null);

  const summary = { peakHour: "2026-11-20 14:00", peakKwh: 9, hourly: [] };
  const done = await store.markCompleted(id, { summary, outputKey: `output/${id}.json` });
  assert.equal(done.status, "COMPLETED");
  assert.equal(done.workerName, "worker-2");
  assert.deepEqual(done.summary, summary);
  assert.deepEqual(
    done.history.map((step) => `${step.status}${step.attempt ? step.attempt : ""}`),
    ["QUEUED", "PROCESSING1", "RETRYING1", "PROCESSING2", "COMPLETED2"],
  );

  assert.equal(await store.startAttempt(id, "worker-3"), null, "finished jobs are not picked up again");
});

test("failed jobs keep their error", async () => {
  const id = randomUUID();
  await store.createJob({ id, fileName: "b.csv", inputKey: `input/${id}.csv` });
  await store.startAttempt(id, "w");
  const failed = await store.markFailed(id, "bad file");
  assert.equal(failed.status, "FAILED");
  assert.equal(failed.error, "bad file");
});

test("lists jobs newest first", async () => {
  const jobs = await store.listJobs(10);
  assert.ok(jobs.length >= 2);
  assert.ok(jobs[0].createdAt >= jobs[1].createdAt);
  assert.equal(await store.getJob(randomUUID()), null);
});
