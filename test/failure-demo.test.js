// The viva demo, as a test: with "Simulate worker failure" the first attempt
// fails, SQS (here the local queue) makes the job visible again, and the next
// attempt completes it. One job id, one result, the full timeline.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createWorker } from "../src/worker.js";
import { makePlatform, nextMessage, quietLogger, SAMPLE_CSV } from "./helpers.js";

let platform;
afterEach(() => platform?.cleanup());

test("Queued -> Processing -> Retrying -> Processing -> Completed, same job id", async () => {
  platform = await makePlatform({ visibilityTimeoutSeconds: 0.3 });
  const workerA = createWorker({ ...platform, logger: quietLogger, name: "worker-a" });
  const workerB = createWorker({ ...platform, logger: quietLogger, name: "worker-b" });

  const job = await platform.jobsService.submit({
    fileName: "energy.csv",
    content: Buffer.from(SAMPLE_CSV),
    simulateFailure: true,
  });

  // Attempt 1: worker A "crashes".
  const first = await nextMessage(platform.queue);
  assert.equal(await workerA.handle(first), "simulated-failure");
  const retrying = await platform.store.getJob(job.id);
  assert.equal(retrying.status, "RETRYING");
  assert.equal(retrying.attempts, 1);
  assert.match(retrying.error, /Simulated worker failure/);

  // The message was not deleted, only hidden.
  assert.equal(platform.queue.size(), 1);
  assert.deepEqual(await platform.queue.receive({ waitSeconds: 0 }), [], "hidden during the visibility timeout");

  // Attempt 2: the same message comes back, worker B completes it.
  const second = await nextMessage(platform.queue);
  assert.equal(second.id, first.id, "same SQS message");
  assert.equal(second.receiveCount, 2);
  assert.equal(await workerB.handle(second), "completed");

  const done = await platform.store.getJob(job.id);
  assert.equal(done.id, job.id);
  assert.equal(done.status, "COMPLETED");
  assert.equal(done.attempts, 2);
  assert.equal(done.workerName, "worker-b");
  assert.equal(done.error, null);
  assert.deepEqual(
    done.history.map((step) => [step.status, step.attempt ?? null, step.worker ?? null]),
    [
      ["QUEUED", null, null],
      ["PROCESSING", 1, "worker-a"],
      ["RETRYING", 1, null],
      ["PROCESSING", 2, "worker-b"],
      ["COMPLETED", 2, null],
    ],
  );
  assert.equal(platform.queue.size(), 0, "deleted only after success");
  assert.equal((await platform.store.listJobs()).length, 1, "one job, one result");
});

test("without the option the job completes on the first attempt", async () => {
  platform = await makePlatform();
  const job = await platform.jobsService.submit({ fileName: "energy.csv", content: Buffer.from(SAMPLE_CSV) });
  await createWorker({ ...platform, logger: quietLogger }).handle(await nextMessage(platform.queue));
  const done = await platform.store.getJob(job.id);
  assert.equal(done.status, "COMPLETED");
  assert.equal(done.attempts, 1);
});

test("the upload form field turns the option on", async () => {
  platform = await makePlatform();
  const { createApp } = await import("../src/api.js");
  const server = createApp({ ...platform, logger: quietLogger }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const form = new FormData();
    form.append("file", new Blob([SAMPLE_CSV]), "energy.csv");
    form.append("simulateFailure", "true");
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/jobs`, { method: "POST", body: form });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).simulateFailure, true);
  } finally {
    server.close();
  }
});
