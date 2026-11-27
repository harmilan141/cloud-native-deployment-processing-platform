// The worker: takes one job at a time from the queue and processes it.
//
// The key rule: the queue message is deleted ONLY after the result is saved.
// If the worker fails or crashes before that, the message is still in SQS.
// When its visibility timeout ends, SQS hands it to a worker again, with the
// same job id, so the job is retried without anyone doing anything.
import { CsvError, hourlyToCsv, summarizeEnergyCsv } from "./csv-processor.js";
import { resultKeys } from "./jobs-service.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createWorker({ store, storage, queue, config, logger, name = config.workerName }) {
  let running = false;
  let loop = null;

  // Processes one queue message. Returns what happened (used by tests and logs).
  async function handle(message) {
    let jobId;
    try {
      jobId = JSON.parse(message.body).jobId;
    } catch {
      jobId = undefined;
    }
    if (!jobId) {
      logger.warn("dropping unreadable message", { worker: name, body: message.body });
      await queue.delete(message.receiptHandle);
      return "dropped";
    }

    const job = await store.startAttempt(jobId, name);
    if (!job) {
      // Already finished (SQS can deliver a message twice) or unknown: nothing to do.
      await queue.delete(message.receiptHandle);
      return "skipped";
    }
    logger.info("attempt started", { jobId, attempt: job.attempts, worker: name });

    try {
      await sleep(config.processingDelayMs);

      if (job.simulateFailure && job.attempts === 1) {
        // The failure demo: behave like a worker that crashed mid-job. It
        // simply stops without deleting the message. Nothing else is needed:
        // SQS makes the message visible again after the visibility timeout
        // and the next attempt (maybe on the other worker) completes the job.
        await store.markRetrying(
          jobId,
          `Simulated worker failure on attempt 1 (${name}). The message was not deleted, so SQS will deliver the same job again.`,
        );
        logger.warn("simulated worker failure", { jobId, attempt: job.attempts, worker: name });
        return "simulated-failure";
      }

      const csv = (await storage.get(job.inputKey)).toString("utf8");
      const summary = summarizeEnergyCsv(csv);
      const keys = resultKeys(jobId);
      const result = { jobId, fileName: job.fileName, processedBy: name, attempts: job.attempts, ...summary };
      await storage.put(keys.json, JSON.stringify(result, null, 2), "application/json");
      await storage.put(keys.csv, hourlyToCsv(summary), "text/csv");

      await store.markCompleted(jobId, { summary, outputKey: keys.json });
      await queue.delete(message.receiptHandle);
      logger.info("job completed", { jobId, attempt: job.attempts, worker: name, peakHour: summary.peakHour });
      return "completed";
    } catch (error) {
      if (error instanceof CsvError || job.attempts >= config.maxAttempts) {
        // A broken file will not get better on retry; and we stop after MAX_ATTEMPTS.
        await store.markFailed(jobId, error.message);
        await queue.delete(message.receiptHandle);
        logger.warn("job failed", { jobId, attempt: job.attempts, worker: name, error: error.message });
        return "failed";
      }
      // Leave the message in the queue: it comes back after the visibility timeout.
      await store.markRetrying(jobId, `Attempt ${job.attempts} failed: ${error.message}`);
      logger.warn("attempt failed, will retry", { jobId, attempt: job.attempts, worker: name, error: error.message });
      return "retry";
    }
  }

  async function run() {
    logger.info("worker started", { worker: name });
    while (running) {
      try {
        const messages = await queue.receive({ waitSeconds: config.pollWaitSeconds });
        for (const message of messages) await handle(message);
      } catch (error) {
        logger.error("worker loop error", { worker: name, error: error.message });
        await sleep(2000);
      }
    }
    logger.info("worker stopped", { worker: name });
  }

  return {
    name,
    handle,
    start() {
      if (running) return;
      running = true;
      loop = run();
    },
    async stop() {
      running = false;
      await loop;
    },
  };
}
