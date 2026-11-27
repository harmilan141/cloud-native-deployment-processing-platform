// Files in an S3 bucket. The bucket is private; results are shared through
// short-lived signed links. Credentials come from the EC2 instance role, so
// no access keys are stored anywhere.
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export function createS3Storage({ bucket, awsRegion, client }) {
  const s3 = client ?? new S3Client({ region: awsRegion });

  return {
    kind: "s3",

    async put(key, body, contentType = "application/octet-stream") {
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
    },

    async get(key) {
      const response = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return Buffer.from(await response.Body.transformToByteArray());
    },

    // A link that opens the file straight from S3 for 15 minutes.
    async downloadUrl(key, fileName) {
      const command = new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ResponseContentDisposition: `inline; filename="${fileName}"`,
      });
      return getSignedUrl(s3, command, { expiresIn: 900 });
    },
  };
}
