// A complete platform in memory for tests: memory store, temp-folder storage,
// local queue with a short visibility timeout, quiet logger.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createJobsService } from "../src/jobs-service.js";
import { createLocalQueue } from "../src/queue/local.js";
import { createLocalStorage } from "../src/storage/local.js";
import { createMemoryStore } from "../src/store/memory.js";

export const quietLogger = { info() {}, warn() {}, error() {} };

export async function makePlatform({ visibilityTimeoutSeconds = 0.2, maxAttempts = 3 } = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "cndp-test-"));
  const config = {
    mode: "all",
    store: "memory",
    storage: "local",
    queue: "local",
    version: "test",
    maxAttempts,
    processingDelayMs: 0,
    pollWaitSeconds: 1,
    maxUploadBytes: 1024 * 1024,
    workerName: "test-worker",
  };
  const store = createMemoryStore();
  const storage = createLocalStorage({ dataDir });
  const queue = createLocalQueue({ visibilityTimeoutSeconds, maxReceiveCount: maxAttempts + 1 });
  const jobsService = createJobsService({ store, storage, queue, logger: quietLogger });
  return {
    config,
    store,
    storage,
    queue,
    jobsService,
    cleanup: () => rm(dataDir, { recursive: true, force: true }),
  };
}

export const SAMPLE_CSV = `timestamp,building,meter_id,kwh
2026-11-20T08:00:00Z,Library,LIB-01,10
2026-11-20T09:00:00Z,Library,LIB-01,30
2026-11-20T09:30:00Z,Hostel-A,HSA-01,5
`;

export async function nextMessage(queue, waitSeconds = 2) {
  const [message] = await queue.receive({ waitSeconds });
  if (!message) throw new Error("expected a queue message");
  return message;
}
