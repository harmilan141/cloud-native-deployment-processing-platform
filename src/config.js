// All settings come from environment variables. Every value has a default
// that runs the whole platform on a laptop with no AWS account:
//   STORE=memory, STORAGE=local, QUEUE=local, MODE=all
// On EC2 the same code runs with STORE=postgres, STORAGE=s3, QUEUE=sqs.
import os from "node:os";

const env = process.env;

function int(name, fallback) {
  const value = env[name];
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${name} must be a non-negative number, got "${value}"`);
  }
  return parsed;
}

function oneOf(name, allowed, fallback) {
  const value = env[name] || fallback;
  if (!allowed.includes(value)) {
    throw new Error(`${name} must be one of ${allowed.join(", ")}, got "${value}"`);
  }
  return value;
}

export function loadConfig() {
  const config = {
    port: int("PORT", 3000),
    // api: web page + HTTP API only. worker: job processing only. all: both.
    mode: oneOf("MODE", ["api", "worker", "all"], "all"),
    store: oneOf("STORE", ["memory", "postgres"], "memory"),
    storage: oneOf("STORAGE", ["local", "s3"], "local"),
    queue: oneOf("QUEUE", ["local", "sqs"], "local"),

    databaseUrl: env.DATABASE_URL || "",
    awsRegion: env.AWS_REGION || "ap-south-1",
    bucket: env.S3_BUCKET || "",
    queueUrl: env.SQS_QUEUE_URL || "",
    dataDir: env.DATA_DIR || "./data",

    // Worker behaviour.
    workerCount: int("WORKER_COUNT", 1),
    workerName: env.WORKER_NAME || os.hostname(),
    maxAttempts: int("MAX_ATTEMPTS", 3),
    // Pause while a job is "Processing", so the jobs page can show the step.
    processingDelayMs: int("PROCESSING_DELAY_MS", 3000),
    // Local queue only: how long a received message stays hidden. On AWS the
    // queue's own VisibilityTimeout (set in CloudFormation) decides this.
    visibilityTimeoutSeconds: int("VISIBILITY_TIMEOUT_SECONDS", 15),
    pollWaitSeconds: int("POLL_WAIT_SECONDS", 20),

    maxUploadBytes: int("MAX_UPLOAD_MB", 5) * 1024 * 1024,
    version: env.APP_VERSION || "local",
  };

  if (config.store === "postgres" && !config.databaseUrl) {
    throw new Error("STORE=postgres needs DATABASE_URL");
  }
  if (config.storage === "s3" && !config.bucket) {
    throw new Error("STORAGE=s3 needs S3_BUCKET");
  }
  if (config.queue === "sqs" && !config.queueUrl) {
    throw new Error("QUEUE=sqs needs SQS_QUEUE_URL");
  }
  if (config.queue === "local" && config.mode !== "all") {
    throw new Error("QUEUE=local lives inside one process, so it needs MODE=all");
  }
  return config;
}
