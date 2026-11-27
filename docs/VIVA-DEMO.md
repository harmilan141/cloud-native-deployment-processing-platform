# Viva demo script (about 10 minutes)

**Before the viva:** the stack is running, one deploy has succeeded, the jobs page is open, and `samples/campus-energy-sample.csv` is on the laptop. Open in tabs: the GitHub Actions page, the SQS queue in the AWS console, and a Session Manager terminal on the instance.

## 1. The platform deploys itself (start first, it takes ~5 min)

1. Make a small visible change, for example the subtitle in `public/index.html`, then commit and push to `main`.
2. Show **Actions → CI/CD**: *test* (unit tests, image build), then *deploy*: OIDC sign-in, push to ECR, SSM runs `deploy.sh` on EC2, health check.
3. Point out: no AWS keys in GitHub (Settings → Variables holds only a role ARN), and no SSH (port 22 is closed).
4. Come back at the end: the page shows the new subtitle, and the header shows the new commit id.

## 2. A normal job

1. Upload the sample **without** the checkbox.
2. The row goes **Queued → Processing → Completed** within a few seconds. Expand it: the timeline, the hourly chart with the peak hour highlighted, the counts.
3. Open the **JSON** and **CSV** result links. These are signed S3 links, so the bucket itself stays private.

## 3. The failure demo (the highlight)

1. Upload the same file **with Simulate worker failure** ticked.
2. Narrate as it happens:
   - **Processing #1** on one worker: it received the SQS message, and SQS hid it from the others.
   - **Retrying:** the attempt failed and the worker did *not* delete the message. In the SQS console the message shows as *in flight*.
   - After about 20 seconds (the visibility timeout), the message becomes visible again and **Processing #2** starts, often on the *other* worker.
   - **Completed**, with Attempts = 2, the same job id, and one result.
3. Key sentence: *"The message is deleted only after the result is saved. So any failure, simulated or real, ends with the job back in the queue, and nothing has to notice the failure."*

## 4. A real crash (optional, convincing)

In the Session Manager terminal:

```bash
cd /opt/platform && sudo docker ps --format "{{.ID}}  {{.Names}}"   # worker ids and names
```

Upload a file (no checkbox). While it shows *Processing*, kill the worker shown in its **Worker** column. That value is the container id, which `docker kill` accepts:

```bash
sudo docker kill <worker id from the row>
```

The job stays *Processing #1*. About 20 seconds later the other worker picks it up as **Processing #2** and completes it. Tip: set `PROCESSING_DELAY_MS=10000` beforehand ([AWS-SETUP.md](AWS-SETUP.md), step 5) for a wider window. `sudo docker compose up -d` brings the killed worker back.

## 5. Parallel processing

Upload 4-5 files quickly. The **Worker** column shows both workers busy at the same time.

## 6. Hadoop comparison (prepared beforehand)

Show `hadoop/output/hadoop-hourly.tsv` from the MapReduce run on HDFS, then:

```bash
node scripts/compare-hadoop.js hadoop/output/hadoop-hourly.tsv http://<server>/api/jobs/<job id>/result
```

Every hour matches, and both find the same peak hour. See [HADOOP.md](HADOOP.md).

## Likely questions

**Why a queue instead of processing during the upload?** The upload returns at once, slow work doesn't block the web server, workers can be added for more throughput, and failed work is retried automatically.

**What is the visibility timeout?** After a worker receives a message, SQS hides it from others for that long (20 s here). If the worker deletes it in time, it's gone. If not, it comes back. It must be longer than a normal job takes.

**How do you stop a job from being processed twice?** Two protections. The message is hidden while a worker has it. And `startAttempt` in `src/store/postgres.js` only succeeds if the job is unfinished and the attempt count is unchanged (`WHERE attempts = $5`). A worker that receives a finished job deletes the message and skips it.

**What if the file is broken?** The job fails at once with a clear reason, without retries.

**What if every attempt fails?** After 3 attempts the job is marked *Failed*. If a message keeps returning, for example because the workers crash, SQS moves it to the dead-letter queue after 4 deliveries.

**Why one EC2 instance and not ECS or a load balancer?** It meets the requirement at the lowest cost and is easy to explain. The design scales out without code changes: the workers are stateless and only talk to SQS, S3 and the database, so they could run on more instances or on ECS.

**How does GitHub get AWS access without a password?** OIDC. GitHub issues a signed, short-lived token for the run, and AWS trusts it only for this repository's `main` branch (the trust policy in `GitHubDeployRole`). The role may only push to this ECR repository, upload to `deploy/` in the bucket, and run commands on this instance.

**Where are the credentials of the app itself?** There are none in the code or the files. The containers use the EC2 instance role (`InstanceRole`), limited to this bucket and this queue.

**What is the AMI for?** It is a saved copy of the configured server, used to launch identical instances, such as the Hadoop one, without setting them up again.

**How is the MapReduce job related?** Same input, same rules (`hadoop/src/cndp/EnergyParsing.java` mirrors `src/csv-processor.js`). Map: line → (hour, kWh). Combine and reduce: sum per hour. It shows the batch, distributed way of doing the same computation, and it is kept separate from the live flow.
