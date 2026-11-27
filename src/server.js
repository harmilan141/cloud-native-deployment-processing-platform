// Starts the platform. MODE decides what this process runs:
//   all    : web page + API + WORKER_COUNT workers (laptop default)
//   api    : web page + API only     (EC2 container "api")
//   worker : one worker only         (EC2 containers "worker", run two for parallel processing)
import { createApp } from "./api.js";
import { loadConfig } from "./config.js";
import { createJobsService } from "./jobs-service.js";
import { logger } from "./logger.js";
import { createQueue } from "./queue/index.js";
import { createStorage } from "./storage/index.js";
import { createStore } from "./store/index.js";
import { createWorker } from "./worker.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function initStore(store) {
  // The database container may still be starting: try for about a minute.
  for (let attempt = 1; ; attempt += 1) {
    try {
      await store.init();
      return;
    } catch (error) {
      if (attempt >= 30) throw error;
      logger.warn("database not ready, retrying", { attempt, error: error.message });
      await sleep(2000);
    }
  }
}

async function main() {
  const config = loadConfig();
  const store = createStore(config);
  const storage = createStorage(config);
  const queue = createQueue(config);
  await initStore(store);

  let server = null;
  if (config.mode !== "worker") {
    const jobsService = createJobsService({ store, storage, queue, logger });
    const app = createApp({ store, storage, jobsService, config, logger });
    server = app.listen(config.port, () => {
      logger.info("platform listening", { url: `http://localhost:${config.port}`, ...config, databaseUrl: undefined });
    });
  }

  const workers = [];
  if (config.mode !== "api") {
    const count = config.mode === "worker" ? 1 : config.workerCount;
    for (let i = 1; i <= count; i += 1) {
      const name = count > 1 ? `${config.workerName}-${i}` : config.workerName;
      workers.push(createWorker({ store, storage, queue, config, logger, name }));
    }
    workers.forEach((worker) => worker.start());
  }

  async function shutdown(signal) {
    logger.info("shutting down", { signal });
    server?.close();
    queue.close?.();
    await Promise.all(workers.map((worker) => worker.stop()));
    await store.close();
    process.exit(0);
  }
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((error) => {
  logger.error("startup failed", { error: error.message });
  process.exit(1);
});
