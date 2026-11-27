# How it works, from the basics up

## 1. The idea in one paragraph

A campus has electricity meters that record usage every 15 minutes. Someone uploads a day of readings as a CSV file. The platform adds the readings up per hour and finds the busiest hour (the **peak hour**). Instead of doing the work while the user waits, it puts the job in a queue and a separate **worker** does it in the background. If a worker breaks halfway, the job is not lost: the queue gives it to a worker again.

## 2. The basic words

| Word | Plain meaning |
| --- | --- |
| **Server** | A computer that is always on and answers requests. Here: one **EC2 instance**, a computer rented from AWS. |
| **API** | The part of the program that receives requests ("here is a file", "show me the jobs") and answers them. |
| **Worker** | A program that does the slow work in the background. We run two. |
| **Docker image** | The program packed with everything it needs, so it runs the same on any computer. |
| **Container** | A running copy of an image. The API, the two workers and the database each run in a container. |
| **Docker Compose** | One file (`deploy/compose.prod.yaml`) that starts all the containers together. |
| **S3** | AWS storage for files. Uploaded CSVs go into `input/`, results into `output/`. |
| **SQS** | An AWS queue: a list of jobs waiting for a worker. |
| **PostgreSQL** | The database: one row per job with its status, attempts, timeline and result summary. |
| **IAM** | AWS permissions: who may do what. The server may read and write only its own bucket and queue. |
| **ECR** | AWS's store for Docker images. |
| **CloudFormation** | A file (`infra/platform.yaml`) that describes all the AWS resources. AWS creates them all from it. |
| **GitHub Actions** | Robots on GitHub that run steps (test, build, deploy) whenever you push code. |

## 3. What happens when you upload a file

Think of a restaurant.

1. **You order.** You upload `energy.csv`.
2. **The waiter (API)** puts the file in the store room (S3), writes the order in the book (PostgreSQL) as *Queued*, and pins a ticket with the order number on the board (SQS). Then the waiter tells you "order received". You don't wait for the cooking.
3. **A cook (worker)** takes the ticket from the board. Taking it doesn't destroy it. SQS just **hides** it for 20 seconds so no other cook takes it too. The cook writes *Processing* in the book, fetches the file, does the sums, puts the result in the store room and writes *Completed*.
4. **Only now** does the cook throw the ticket away (deletes the SQS message).
5. The jobs page reads the book every 2 seconds, so you see the status change live.

## 4. What happens when a worker fails

Suppose the cook faints in step 3. The ticket was only hidden, not thrown away. After 20 seconds (the **visibility timeout**) it **reappears on the board**, and another cook (or the same one, back on their feet) takes it. The order number is the same, so the book shows one order:

```text
Queued → Processing #1 (worker-1) → Retrying → Processing #2 (worker-2) → Completed
```

The **Simulate worker failure** checkbox makes the first attempt stop on purpose without throwing the ticket away, which is exactly what a crash looks like to SQS. Nothing else in the platform knows it is a simulation: the recovery is real.

Safety rules:

- **A broken file** (no `timestamp`/`kwh` columns, no valid rows) fails at once. Retrying a broken file would only fail again.
- **After 3 failed attempts** the job is marked *Failed* and the ticket is removed.
- **Dead-letter queue:** if a ticket keeps coming back (for example, every worker crashes on it), SQS moves it to a separate queue after 4 deliveries, where it can be inspected.
- **Duplicates:** SQS can, rarely, deliver a ticket twice. A worker that gets a ticket for an already completed job just throws it away.

## 5. Two workers: parallel processing

Both workers ask SQS for work. When five files are uploaded at once, each worker takes one at a time, so two jobs are processed at the same time. The **Worker** column on the jobs page shows who did which job. More workers would mean more parallel jobs, and none of the other code changes.

## 6. Automatic deployment

When someone pushes to `main` on GitHub:

1. **Test:** GitHub Actions installs the project and runs `npm test`. If a test fails, nothing is deployed.
2. **Sign in to AWS without a password.** GitHub gives the run a short-lived identity token, and AWS trusts tokens from *this repository's main branch only* (OIDC). No AWS keys are stored in GitHub.
3. **Build** the Docker image, tag it with the commit id, and **push** it to ECR.
4. **Deploy:** through AWS Systems Manager (SSM), tell the EC2 instance to run `deploy.sh`. The script pulls the new image and restarts the containers. No SSH key is involved, and port 22 is closed.
5. **Check:** the workflow opens `http://<server>/health` and checks the new commit id is live. The page header shows the version too.

## 7. Where each requirement is met

| Requirement | Where |
| --- | --- |
| Deploy an application automatically | `.github/workflows/ci-cd.yml`, `deploy/` |
| Docker image in ECR, one EC2 instance | `Dockerfile`, `infra/platform.yaml` |
| S3 for input and output | `src/storage/s3.js`, bucket in `infra/platform.yaml` |
| SQS for jobs, retries | `src/queue/sqs.js`, `src/worker.js`, queue + dead-letter queue in `infra/platform.yaml` |
| IAM permissions | `InstanceRole` and `GitHubDeployRole` in `infra/platform.yaml` |
| PostgreSQL | `src/store/postgres.js`, `src/store/schema.sql` |
| One processing job (hourly totals, peak hour) | `src/csv-processor.js` |
| Jobs page: status, attempts, result link | `public/` |
| Failure demo | `src/worker.js` (the `simulateFailure` branch), `test/failure-demo.test.js` |
| AMI + Hadoop MapReduce on HDFS | `docs/HADOOP.md`, `hadoop/` |

## 8. If the assessment needs NoSQL

Keep the computed summaries in PostgreSQL and move **job status** to DynamoDB: a table with partition key `id`, and the same five methods as `src/store/memory.js` (`createJob`, `getJob`, `listJobs`, `startAttempt`, `markRetrying/Completed/Failed`). Use a conditional update (`ConditionExpression: attempts = :expected`) in `startAttempt`, which is the same protection the PostgreSQL version gets from `WHERE attempts = $5`. Because the store is chosen in `src/store/index.js`, no other file changes.
