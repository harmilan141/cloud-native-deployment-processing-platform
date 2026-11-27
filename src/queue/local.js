// An in-process queue that behaves like SQS, so the failure demo works on a
// laptop exactly as it does on AWS:
//
// - receive() hides a message for `visibilityTimeoutSeconds` instead of removing it.
// - Only delete() removes it. A worker that fails (or crashes) never deletes,
//   so the message becomes visible again and another attempt picks it up.
// - After `maxReceiveCount` deliveries the message moves to a dead-letter list,
//   like an SQS redrive policy.
import { randomUUID } from "node:crypto";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createLocalQueue({ visibilityTimeoutSeconds = 15, maxReceiveCount = 4 } = {}) {
  const messages = [];
  const deadLetters = [];
  let closed = false;

  function takeVisible() {
    const now = Date.now();
    for (let i = 0; i < messages.length; i += 1) {
      const message = messages[i];
      if (message.visibleAt > now) continue;
      if (message.receiveCount >= maxReceiveCount) {
        deadLetters.push(...messages.splice(i, 1));
        i -= 1;
        continue;
      }
      message.receiveCount += 1;
      message.visibleAt = now + visibilityTimeoutSeconds * 1000;
      message.receiptHandle = randomUUID();
      return { id: message.id, body: message.body, receiptHandle: message.receiptHandle, receiveCount: message.receiveCount };
    }
    return null;
  }

  return {
    kind: "local",
    deadLetters,

    async send(body) {
      const message = { id: randomUUID(), body: JSON.stringify(body), visibleAt: 0, receiveCount: 0, receiptHandle: null };
      messages.push(message);
      return message.id;
    },

    // Long polling: waits up to `waitSeconds` for a message, like SQS WaitTimeSeconds.
    async receive({ waitSeconds = 20 } = {}) {
      const until = Date.now() + waitSeconds * 1000;
      do {
        const message = takeVisible();
        if (message) return [message];
        if (closed) return [];
        await sleep(100);
      } while (Date.now() < until);
      return [];
    },

    async delete(receiptHandle) {
      const index = messages.findIndex((message) => message.receiptHandle === receiptHandle);
      if (index >= 0) messages.splice(index, 1);
    },

    close() {
      closed = true;
    },

    size: () => messages.length,
  };
}
