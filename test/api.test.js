import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createApp } from "../src/api.js";
import { createWorker } from "../src/worker.js";
import { makePlatform, nextMessage, quietLogger, SAMPLE_CSV } from "./helpers.js";

let platform;
let server;
let base;

before(async () => {
  platform = await makePlatform();
  const app = createApp({ ...platform, logger: quietLogger });
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.close();
  await platform.cleanup();
});

function upload(content, fileName = "energy.csv", fields = {}) {
  const form = new FormData();
  form.append("file", new Blob([content], { type: "text/csv" }), fileName);
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return fetch(`${base}/api/jobs`, { method: "POST", body: form });
}

test("health check", async () => {
  const response = await fetch(`${base}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, version: "test" });
});

test("upload, process and download the result", async () => {
  const response = await upload(SAMPLE_CSV);
  assert.equal(response.status, 201);
  const job = await response.json();
  assert.equal(job.status, "QUEUED");

  const pending = await fetch(`${base}/api/jobs/${job.id}/result`);
  assert.equal(pending.status, 409);

  await createWorker({ ...platform, logger: quietLogger }).handle(await nextMessage(platform.queue));

  const listed = await (await fetch(`${base}/api/jobs`)).json();
  assert.equal(listed.find((j) => j.id === job.id).status, "COMPLETED");

  const result = await (await fetch(`${base}/api/jobs/${job.id}/result`)).json();
  assert.equal(result.peakHour, "2026-11-20 09:00");

  const csv = await (await fetch(`${base}/api/jobs/${job.id}/result?format=csv`)).text();
  assert.equal(csv.split("\n")[0], "hour,total_kwh");
});

test("rejects missing, empty and non-CSV uploads", async () => {
  assert.equal((await fetch(`${base}/api/jobs`, { method: "POST", body: new FormData() })).status, 400);
  assert.equal((await upload("")).status, 400);
  assert.equal((await upload("hello", "notes.txt")).status, 400);
});

test("rejects files over the size limit", async () => {
  const response = await upload("x".repeat(1024 * 1024 + 1));
  assert.equal(response.status, 413);
});

test("unknown jobs give 404", async () => {
  assert.equal((await fetch(`${base}/api/jobs/not-a-uuid`)).status, 404);
  assert.equal((await fetch(`${base}/api/jobs/00000000-0000-4000-8000-000000000000`)).status, 404);
});

test("serves the jobs page and the sample file", async () => {
  assert.match(await (await fetch(`${base}/`)).text(), /Cloud-Native Deployment &amp; Processing Platform/);
  assert.match(await (await fetch(`${base}/samples/campus-energy-sample.csv`)).text(), /^timestamp,building,meter_id,kwh/);
});
