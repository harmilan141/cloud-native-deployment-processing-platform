#!/usr/bin/env bash
# Runs ON the EC2 instance. GitHub Actions sends it through AWS Systems
# Manager (SSM) after pushing a new image, so no SSH key is needed.
#
#   bash /opt/platform/deploy.sh <ecr-image:tag> <version>
set -euo pipefail

IMAGE="$1"
VERSION="$2"
# SSM runs commands as root, sometimes without HOME; docker login needs it.
export HOME="${HOME:-/root}"

cd /opt/platform
set -a
. ./.env # AWS_REGION, S3_BUCKET, SQS_QUEUE_URL, POSTGRES_PASSWORD
set +a

echo "Deploying $IMAGE"
aws s3 cp "s3://$S3_BUCKET/deploy/compose.yaml" compose.yaml --region "$AWS_REGION" --only-show-errors

# Log in to ECR with the instance role, so docker can pull the private image.
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "${IMAGE%%/*}"

export IMAGE APP_VERSION="$VERSION"
docker compose up -d --remove-orphans

# Wait until the new version answers on port 80.
for _ in $(seq 1 45); do
  if curl -fsS http://localhost/health 2>/dev/null | grep -q "\"version\":\"$VERSION\""; then
    echo "Version $VERSION is live"
    docker compose ps
    docker image prune -af --filter "until=24h" >/dev/null || true
    exit 0
  fi
  sleep 2
done

echo "Version $VERSION did not become healthy" >&2
docker compose ps >&2
docker compose logs --tail 60 api worker >&2
exit 1
