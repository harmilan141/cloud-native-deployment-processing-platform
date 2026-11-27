// What happens when someone uploads a CSV:
//   1. save the file to storage (S3)     input/<jobId>.csv
//   2. write the job record (PostgreSQL)  status QUEUED
//   3. put the job id on the queue (SQS)  a worker will pick it up
// The upload request returns right away; the work happens in the background.
import { randomUUID } from "node:crypto";

export const resultKeys = (jobId) => ({ json: `output/${jobId}.json`, csv: `output/${jobId}-hourly.csv` });

export function createJobsService({ store, storage, queue, logger }) {
  return {
    async submit({ fileName, content, simulateFailure = false }) {
      const id = randomUUID();
      const inputKey = `input/${id}.csv`;

      await storage.put(inputKey, content, "text/csv");
      const job = await store.createJob({ id, fileName, inputKey, simulateFailure });
      try {
        await queue.send({ jobId: id });
      } catch (error) {
        logger.error("could not queue job", { jobId: id, error: error.message });
        return store.markFailed(id, `Could not queue the job: ${error.message}`);
      }
      logger.info("job queued", { jobId: id, fileName, simulateFailure });
      return job;
    },
  };
}
