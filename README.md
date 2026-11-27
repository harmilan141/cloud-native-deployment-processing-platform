# Cloud-Native Deployment & Processing Platform

Upload a CSV of campus energy readings, and the platform works out the **total kWh for every hour** and the **peak hour**. The work happens in the background through **Amazon S3** (files), **Amazon SQS** (job queue) and **worker** containers, and the jobs page shows each job's progress live.

The project has three parts:

1. **Automatic deployment.** Every push to `main` is tested, built into a Docker image, pushed to **Amazon ECR** and deployed to one **EC2** instance by **GitHub Actions**. No AWS keys are stored in GitHub (OIDC).
2. **File processing.** One CSV format, one job type: hourly totals and the peak hour.
3. **Recovery from worker failure.** Tick **Simulate worker failure** when uploading. The first attempt fails, SQS makes the job available again, and the next attempt completes it. The jobs page shows **Queued → Processing → Retrying → Processing → Completed** for the same job id, with one result.

For UCS531, the same CSV is also processed by a **Java MapReduce job on HDFS** (in `hadoop/`), and a script checks that both give the same hourly totals.

## How it works

```text
            Browser: jobs page (upload, status, attempts, result link)
                │
                ▼
   ┌──────────── EC2 instance (Docker Compose) ────────────┐
   │  api ──────────────► PostgreSQL                       │
   │   │  job records,      (status, attempts, history,    │
   │   │  results            computed summaries)           │
   │   │                         ▲                          │
   │   │                  worker-1, worker-2                │
   └───┼─────────────────────────┼──────────────────────────┘
       │ 1. save CSV        3. read CSV, write result
       ▼                         │
   Amazon S3  input/<id>.csv   output/<id>.json, output/<id>-hourly.csv
       │
       │ 2. send {jobId}    4. delete message only after success
       ▼                         │
   Amazon SQS  jobs queue ───────┘    (dead-letter queue after 4 deliveries)

   GitHub push ─► GitHub Actions: test ─► build image ─► ECR ─► SSM: deploy.sh on EC2
```

1. **Upload:** the API saves the file to S3, writes a `QUEUED` job to PostgreSQL and puts `{ jobId }` on SQS. It answers at once.
2. **Process:** a worker receives the message. SQS now hides the message from other workers for 20 seconds (the *visibility timeout*). The worker marks the job `PROCESSING`, reads the CSV from S3, computes the totals, writes the result to S3, marks the job `COMPLETED` and only then **deletes** the message.
3. **Fail and recover:** if an attempt fails or the worker crashes, the message is never deleted. After 20 seconds SQS delivers it again, with the same job id, and a worker tries again. Broken files fail at once (retrying would not help), and after 3 failed attempts the job is marked `FAILED`.

The plain-language explanation, from the basics up, is in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).

## Run it on your computer (no AWS needed)

Requirements: [Node.js 22 or newer](https://nodejs.org).

```bash
npm install
npm start            # open http://localhost:3000
```

On a laptop the same code uses stand-ins: files in `./data` instead of S3, an in-process queue that behaves like SQS (visibility timeout, redelivery) and in-memory job records. Upload `samples/campus-energy-sample.csv` (also downloadable from the page), with and without **Simulate worker failure**.

Two workers, like on EC2:

```bash
WORKER_COUNT=2 npm start                     # macOS / Linux / Git Bash
$env:WORKER_COUNT=2; npm start               # Windows PowerShell
```

Tests (CSV processing, worker, retries, the failure demo, the API and the PostgreSQL queries):

```bash
npm test
```

## Run it on AWS

Step by step, including the GitHub settings: [docs/AWS-SETUP.md](docs/AWS-SETUP.md). In short:

```bash
aws cloudformation deploy --stack-name cndp --template-file infra/platform.yaml \
  --capabilities CAPABILITY_IAM --region ap-south-1
```

Then set the repository variable `AWS_DEPLOY_ROLE_ARN` to the stack's `DeployRoleArn` output, push to `main`, and open the `JobsPageUrl` output.

## Viva demo

The script for the demo, and answers to likely questions: [docs/VIVA-DEMO.md](docs/VIVA-DEMO.md).

## Hadoop MapReduce comparison

[docs/HADOOP.md](docs/HADOOP.md): create an AMI from the configured instance, run `hadoop/run-hadoop.sh` on HDFS, and compare with the worker's output.

## Project layout

| Path                         | What it is                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------- |
| `src/server.js`              | Starts the API, the workers, or both (`MODE=api`, `worker`, `all`)                |
| `src/api.js`                 | HTTP API and the jobs page                                                        |
| `src/jobs-service.js`        | Upload flow: S3 → PostgreSQL → SQS                                                |
| `src/worker.js`              | Takes jobs from the queue, processes them, handles failures and retries           |
| `src/csv-processor.js`       | Hourly totals and peak hour                                                       |
| `src/store/`                 | Job records: PostgreSQL (`postgres.js`, `schema.sql`) or memory                   |
| `src/storage/`, `src/queue/` | S3 or local folder; SQS or local queue                                            |
| `public/`                    | The jobs page (HTML, CSS, JavaScript)                                             |
| `infra/platform.yaml`        | CloudFormation: EC2, S3, SQS + dead-letter queue, ECR, IAM roles, GitHub OIDC     |
| `deploy/`                    | What runs on EC2: `compose.prod.yaml` (api, 2 workers, PostgreSQL), `deploy.sh`   |
| `.github/workflows/`         | CI/CD: test, build, push to ECR, deploy over SSM                                  |
| `hadoop/`                    | Java MapReduce job, local check, and the HDFS run script                          |
| `scripts/`                   | Sample data generator, Hadoop-vs-worker comparison                                |

## CSV format

```csv
timestamp,building,meter_id,kwh
2026-11-20T08:15:00Z,Library,LIB-01,12.4
```

The first line names the columns. The hour comes straight from the timestamp text (`2026-11-20T08:15:00Z` belongs to `2026-11-20 08:00`). Rows with an unreadable timestamp or a kWh value that is not a positive number are skipped and counted. Files up to 5 MB are accepted. Make a bigger sample with `node scripts/generate-sample.js samples/week.csv 7`.

## Settings

| Variable                     | Default      | Meaning                                                  |
| ---------------------------- | ------------ | -------------------------------------------------------- |
| `PORT`                       | `3000`       | Web/API port                                             |
| `MODE`                       | `all`        | `api`, `worker` or `all`                                 |
| `STORE` / `STORAGE` / `QUEUE`| `memory` / `local` / `local` | `postgres` / `s3` / `sqs` on AWS         |
| `DATABASE_URL`               |              | PostgreSQL connection (with `STORE=postgres`)            |
| `S3_BUCKET`, `SQS_QUEUE_URL`, `AWS_REGION` |  | AWS resources (from the CloudFormation outputs)          |
| `WORKER_COUNT`               | `1`          | Workers inside one process (`MODE=all`)                  |
| `MAX_ATTEMPTS`               | `3`          | Attempts before a job is marked `FAILED`                 |
| `PROCESSING_DELAY_MS`        | `3000`       | Pause while `PROCESSING`, so the step is visible         |
| `VISIBILITY_TIMEOUT_SECONDS` | `15`         | Local queue only; on AWS it is the queue setting (20 s)  |
