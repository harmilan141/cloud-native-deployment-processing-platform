import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createWorker } from "../src/worker.js";
import { makePlatform, nextMessage, quietLogger, SAMPLE_CSV } from "./helpers.js";

let platform;
afterEach(() => platform?.cleanup());

function worker(p, name = "worker-a") {
  return createWorker({ ...p, logger: quietLogger, name });
}

test("a job is processed end to end: S3 input -> worker -> result + COMPLETED", async () => {
  platform = await makePlatform();
  const job = await platform.jobsService.submit({ fileName: "energy.csv", content: Buffer.from(SAMPLE_CSV) });
  assert.equal(job.status, "QUEUED");

  const outcome = await worker(platform).handle(await nextMessage(platform.queue));
  assert.equal(outcome, "completed");

  const done = await platform.store.getJob(job.id);
  assert.equal(done.status, "COMPLETED");
  assert.equal(done.attempts, 1);
  assert.equal(done.workerName, "worker-a");
  assert.equal(done.summary.peakHour, "2026-11-20 09:00");
  assert.equal(done.summary.peakKwh, 35);
  assert.deepEqual(
    done.history.map((step) => step.status),
    ["QUEUED", "PROCESSING", "COMPLETED"],
  );

  const result = JSON.parse(await platform.storage.get(done.outputKey));
  assert.equal(result.jobId, job.id);
  assert.equal(result.totalKwh, 45);
  assert.equal(platform.queue.size(), 0, "the message is deleted after success");
});

test("a broken file fails at once, without retries", async () => {
  platform = await makePlatform();
  const job = await platform.jobsService.submit({ fileName: "bad.csv", content: Buffer.from("a,b\n1,2\n") });

  assert.equal(await worker(platform).handle(await nextMessage(platform.queue)), "failed");
  const failed = await platform.store.getJob(job.id);
  assert.equal(failed.status, "FAILED");
  assert.equal(failed.attempts, 1);
  assert.match(failed.error, /timestamp/);
  assert.equal(platform.queue.size(), 0);
});

test("an unexpected error leaves the message in the queue, and the next attempt completes", async () => {
  platform = await makePlatform();
  const job = await platform.jobsService.submit({ fileName: "energy.csv", content: Buffer.from(SAMPLE_CSV) });

  // Storage fails once, like a network blip.
  const realGet = platform.storage.get;
  platform.storage.get = async () => {
    platform.storage.get = realGet;
    throw new Error("network blip");
  };

  assert.equal(await worker(platform).handle(await nextMessage(platform.queue)), "retry");
  assert.equal((await platform.store.getJob(job.id)).status, "RETRYING");
  assert.equal(platform.queue.size(), 1, "the message is not deleted");

  // Hidden until the visibility timeout (0.2 s) ends, then delivered again.
  assert.deepEqual(await platform.queue.receive({ waitSeconds: 0 }), []);
  const again = await nextMessage(platform.queue);
  assert.equal(again.receiveCount, 2);
  assert.equal(await worker(platform, "worker-b").handle(again), "completed");

  const done = await platform.store.getJob(job.id);
  assert.equal(done.status, "COMPLETED");
  assert.equal(done.attempts, 2);
  assert.equal(done.workerName, "worker-b");
});

test("after MAX_ATTEMPTS failures the job is marked FAILED", async () => {
  platform = await makePlatform({ maxAttempts: 2 });
  const job = await platform.jobsService.submit({ fileName: "energy.csv", content: Buffer.from(SAMPLE_CSV) });
  platform.storage.get = async () => {
    throw new Error("storage down");
  };

  assert.equal(await worker(platform).handle(await nextMessage(platform.queue)), "retry");
  assert.equal(await worker(platform).handle(await nextMessage(platform.queue)), "failed");
  const failed = await platform.store.getJob(job.id);
  assert.equal(failed.status, "FAILED");
  assert.equal(failed.attempts, 2);
});

test("a duplicate delivery of a finished job is skipped", async () => {
  platform = await makePlatform();
  const job = await platform.jobsService.submit({ fileName: "energy.csv", content: Buffer.from(SAMPLE_CSV) });
  const message = await nextMessage(platform.queue);
  await worker(platform).handle(message);

  assert.equal(await worker(platform).handle({ ...message, receiptHandle: "old" }), "skipped");
  assert.equal((await platform.store.getJob(job.id)).attempts, 1);
});

test("the worker loop processes jobs on its own", async () => {
  platform = await makePlatform();
  const w = worker(platform);
  w.start();
  const job = await platform.jobsService.submit({ fileName: "energy.csv", content: Buffer.from(SAMPLE_CSV) });
  for (let i = 0; i < 50 && (await platform.store.getJob(job.id)).status !== "COMPLETED"; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  platform.queue.close();
  await w.stop();
  assert.equal((await platform.store.getJob(job.id)).status, "COMPLETED");
});
