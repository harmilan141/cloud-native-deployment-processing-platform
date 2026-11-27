// The HTTP API and the jobs page.
//
//   GET  /health                 is the app up and the database reachable?
//   GET  /api/info               version and settings shown in the page header
//   POST /api/jobs               upload a CSV (form field "file") -> new job
//   GET  /api/jobs               the latest 50 jobs
//   GET  /api/jobs/:id           one job
//   GET  /api/jobs/:id/result    the result (?format=csv for hourly totals as CSV)
import { fileURLToPath } from "node:url";
import express from "express";
import multer from "multer";
import { resultKeys } from "./jobs-service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRUE_VALUES = ["true", "on", "1", "yes"];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createApp({ store, storage, jobsService, config, logger }) {
  const app = express();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });
  const publicDir = fileURLToPath(new URL("../public/", import.meta.url));
  const samplesDir = fileURLToPath(new URL("../samples/", import.meta.url));

  async function findJob(id) {
    if (!UUID.test(id)) throw new HttpError(404, "Job not found");
    const job = await store.getJob(id);
    if (!job) throw new HttpError(404, "Job not found");
    return job;
  }

  app.get("/health", async (req, res) => {
    try {
      await store.ping();
      res.json({ ok: true, version: config.version });
    } catch (error) {
      res.status(503).json({ ok: false, version: config.version, error: "database unreachable" });
    }
  });

  app.get("/api/info", (req, res) => {
    res.json({
      version: config.version,
      mode: config.mode,
      store: config.store,
      storage: config.storage,
      queue: config.queue,
      maxAttempts: config.maxAttempts,
    });
  });

  app.post("/api/jobs", upload.single("file"), async (req, res) => {
    const file = req.file;
    if (!file || file.size === 0) throw new HttpError(400, "Choose a CSV file to upload");
    if (!/\.csv$/i.test(file.originalname)) throw new HttpError(400, "Only .csv files are accepted");

    const simulateFailure = TRUE_VALUES.includes(String(req.body?.simulateFailure ?? "").toLowerCase());
    const fileName = file.originalname.replace(/[^\w.\- ]/g, "_").slice(0, 100);
    const job = await jobsService.submit({ fileName, content: file.buffer, simulateFailure });
    res.status(201).json(job);
  });

  app.get("/api/jobs", async (req, res) => {
    res.json(await store.listJobs(50));
  });

  app.get("/api/jobs/:id", async (req, res) => {
    res.json(await findJob(req.params.id));
  });

  app.get("/api/jobs/:id/result", async (req, res) => {
    const job = await findJob(req.params.id);
    if (job.status !== "COMPLETED") throw new HttpError(409, `The job is ${job.status.toLowerCase()}, not completed yet`);

    const asCsv = req.query.format === "csv";
    const key = asCsv ? resultKeys(job.id).csv : job.outputKey;
    const fileName = `${job.fileName.replace(/\.csv$/i, "")}-${asCsv ? "hourly.csv" : "result.json"}`;

    if (storage.downloadUrl) {
      res.redirect(await storage.downloadUrl(key, fileName));
      return;
    }
    res.type(asCsv ? "text/csv" : "application/json");
    res.setHeader("Content-Disposition", `inline; filename="${fileName}"`);
    res.send(await storage.get(key));
  });

  app.use("/samples", express.static(samplesDir));
  app.use(express.static(publicDir));

  app.use((req, res) => res.status(404).json({ error: "Not found" }));

  // Express 5 passes errors from async handlers here.
  app.use((error, req, res, next) => {
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === "LIMIT_FILE_SIZE";
      res.status(tooLarge ? 413 : 400).json({
        error: tooLarge ? `The file is larger than ${config.maxUploadBytes / 1024 / 1024} MB` : error.message,
      });
      return;
    }
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    logger.error("request failed", { method: req.method, path: req.path, error: error.message });
    res.status(500).json({ error: "Something went wrong on the server" });
  });

  return app;
}
