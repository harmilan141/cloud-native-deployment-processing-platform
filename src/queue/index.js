// How jobs reach workers: an in-process queue (laptop) or Amazon SQS (AWS).
import { createLocalQueue } from "./local.js";
import { createSqsQueue } from "./sqs.js";

export function createQueue(config) {
  return config.queue === "sqs"
    ? createSqsQueue(config)
    : createLocalQueue({ visibilityTimeoutSeconds: config.visibilityTimeoutSeconds, maxReceiveCount: config.maxAttempts + 1 });
}
