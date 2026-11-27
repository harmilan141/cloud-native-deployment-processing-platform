// Amazon SQS. The queue's VisibilityTimeout and its dead-letter queue are set
// in infra/platform.yaml; this file only sends, receives and deletes.
import { DeleteMessageCommand, ReceiveMessageCommand, SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";

export function createSqsQueue({ queueUrl, awsRegion, client }) {
  const sqs = client ?? new SQSClient({ region: awsRegion });
  let abort = new AbortController();

  return {
    kind: "sqs",

    async send(body) {
      const result = await sqs.send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify(body) }));
      return result.MessageId;
    },

    async receive({ waitSeconds = 20 } = {}) {
      try {
        const result = await sqs.send(
          new ReceiveMessageCommand({
            QueueUrl: queueUrl,
            MaxNumberOfMessages: 1,
            WaitTimeSeconds: waitSeconds,
            MessageSystemAttributeNames: ["ApproximateReceiveCount"],
          }),
          { abortSignal: abort.signal },
        );
        return (result.Messages ?? []).map((message) => ({
          id: message.MessageId,
          body: message.Body,
          receiptHandle: message.ReceiptHandle,
          receiveCount: Number(message.Attributes?.ApproximateReceiveCount ?? 1),
        }));
      } catch (error) {
        if (abort.signal.aborted) return [];
        throw error;
      }
    },

    async delete(receiptHandle) {
      await sqs.send(new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: receiptHandle }));
    },

    // Stops a long poll that is waiting, so shutdown is quick.
    close() {
      abort.abort();
      abort = new AbortController();
    },
  };
}
