// A job moves through these states. RETRYING means an attempt failed and SQS
// will hand the same job (same id) to a worker again.
//
//   QUEUED -> PROCESSING -> COMPLETED
//                 |   ^
//                 v   |
//               RETRYING        (after MAX_ATTEMPTS failures: FAILED)
export const STATUS = Object.freeze({
  QUEUED: "QUEUED",
  PROCESSING: "PROCESSING",
  RETRYING: "RETRYING",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
});

export const FINISHED = [STATUS.COMPLETED, STATUS.FAILED];
