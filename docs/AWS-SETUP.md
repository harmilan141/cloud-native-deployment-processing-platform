# Setting it up on AWS

About 20 minutes the first time. Everything is created by one CloudFormation stack and removed by deleting it.

## What you need

- An AWS account and the [AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html), signed in (`aws configure`, or `aws sso login`). Check with `aws sts get-caller-identity`.
- Admin rights on this GitHub repository (to set a variable).
- The commands use region `ap-south-1` (Mumbai) and stack name `cndp`. If you change them, also set the GitHub variables `AWS_REGION` and `STACK_NAME` (step 3).

## 1. Create the stack

From the repository folder:

```bash
aws cloudformation deploy --stack-name cndp --template-file infra/platform.yaml \
  --capabilities CAPABILITY_IAM --region ap-south-1
```

It takes about 3-5 minutes. It creates the S3 bucket, the SQS queue and its dead-letter queue, the ECR repository, the EC2 instance (t3.micro, Amazon Linux 2023) with a fixed public IP, the IAM roles, and the GitHub OIDC trust.

- **"Provider with url https://token.actions.githubusercontent.com already exists"**: your account already trusts GitHub. Add `--parameter-overrides CreateGitHubOidcProvider=false` and run it again (delete the failed stack first if it is in `ROLLBACK_COMPLETE`: `aws cloudformation delete-stack --stack-name cndp`).
- **Forked or renamed the repository?** Add `--parameter-overrides GitHubRepository=<owner>/<name>`. Only that repository's `main` branch may deploy.

Show the outputs:

```bash
aws cloudformation describe-stacks --stack-name cndp --region ap-south-1 \
  --query "Stacks[0].Outputs" --output table
```

The instance installs Docker on its first boot. Give it about 3 minutes before the first deploy.

## 2. What the instance holds

`/opt/platform/.env` is written on first boot. It holds the region, bucket, queue URL and a random database password, and it never leaves the instance. The app containers arrive with the first deploy.

## 3. Connect GitHub to AWS

On GitHub: **Settings → Secrets and variables → Actions → Variables → New repository variable**

| Name | Value |
| --- | --- |
| `AWS_DEPLOY_ROLE_ARN` | the `DeployRoleArn` output |
| `AWS_REGION` | `ap-south-1` (optional; this is the default) |
| `STACK_NAME` | `cndp` (optional; this is the default) |

It's a *variable*, not a secret: a role ARN is not a password. GitHub can only use that role because AWS checks that the sign-in token comes from this repository's `main` branch.

## 4. First deploy

Either push a commit to `main`, or open **Actions → CI/CD → Run workflow**. The run takes about 5 minutes: test → build → push to ECR → deploy over SSM → health check. When it's green, open the `JobsPageUrl` output (for example `http://13.200.x.x`). The header shows the commit it runs.

Every later push to `main` deploys the same way. To roll back, push a revert, or re-run an older run's **deploy** job.

## 5. Look inside the server (no SSH)

AWS console → **EC2 → Instances → cndp-server → Connect → Session Manager → Connect**, then:

```bash
cd /opt/platform
sudo docker compose ps                    # postgres, api, worker-1, worker-2
sudo docker compose logs -f worker        # watch jobs being processed
sudo docker compose exec postgres psql -U platform -c "select id, status, attempts, worker_name from jobs order by created_at desc limit 5;"
```

For a longer *Processing* step in a demo, add `PROCESSING_DELAY_MS=10000` to `/opt/platform/.env` and run the last deploy again (re-run the workflow's deploy job).

## 6. Create an AMI (saved image of the configured server)

After the first successful deploy, the instance has Docker, Compose, swap and the platform on it. Save it as an image:

```bash
ID=$(aws cloudformation describe-stacks --stack-name cndp --region ap-south-1 \
  --query "Stacks[0].Outputs[?OutputKey=='InstanceId'].OutputValue" --output text)
aws ec2 create-image --region ap-south-1 --instance-id "$ID" \
  --name "cndp-configured-$(date +%Y%m%d-%H%M)" --description "Docker, Compose and the platform, configured"
```

The instance reboots for a consistent copy, so the site is down for about a minute. Add `--no-reboot` to avoid that. The AMI contains `/opt/platform/.env`, so **keep the AMI private**. Use it to launch the Hadoop instance ([HADOOP.md](HADOOP.md)), or pass its id as the `LatestAmiId` parameter to build a stack from it.

## 7. Costs, pausing and removing

- t3.micro, 20 GiB gp3 and one public IPv4 address are covered by the AWS Free Tier on eligible accounts. Check **Billing → Free Tier**. S3, SQS and ECR use is a few cents at this size.
- **Pause:** `aws ec2 stop-instances --instance-ids "$ID"`, and `start-instances` to resume. The data and the IP are kept. While stopped, the disk and the idle IP still cost a little.
- **Remove everything:**

  ```bash
  BUCKET=$(aws cloudformation describe-stacks --stack-name cndp --region ap-south-1 \
    --query "Stacks[0].Outputs[?OutputKey=='BucketName'].OutputValue" --output text)
  aws s3 rm "s3://$BUCKET" --recursive          # a bucket must be empty to be deleted
  aws cloudformation delete-stack --stack-name cndp --region ap-south-1
  ```

  Also deregister your AMI and delete its snapshot (EC2 → AMIs, EC2 → Snapshots), and terminate the Hadoop instance if you made one.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Deploy job skipped | `AWS_DEPLOY_ROLE_ARN` is not set (step 3). |
| "Not authorized to perform sts:AssumeRoleWithWebIdentity" | The repository name or branch differs from the stack's `GitHubRepository` parameter. |
| SSM: "InvalidInstanceId" | The instance is still booting or stopped. Wait, start it, and re-run the job. |
| Deploy fails with "did not become healthy" | The log is in the job output. On the instance: `sudo docker compose logs api`. |
| Jobs stay *Queued* | Workers are not running: `sudo docker compose ps`, `sudo docker compose logs worker`. |
| First boot problems | `/var/log/platform-setup.log` on the instance. |
