import { describe, expect, it } from "vitest";
import { MAX_QUEUED_MESSAGES } from "../../src/protocol/messages.js";
import {
  createPendingQueueStore,
  type PendingQueueStore,
} from "../../src/server/pending-queue.js";

const CONV = "conv-1";
const USER = "u-camille";
const OTHER = "u-dana";
const item = (id: string) => ({ id, content: `c-${id}` });

describe("pending-queue store", () => {
  it("enqueues, reads, and shifts in FIFO order", () => {
    const q = createPendingQueueStore();
    q.enqueue(CONV, item("a"), USER);
    q.enqueue(CONV, item("b"), USER);
    expect(q.get(CONV).map((i) => i.id)).toEqual(["a", "b"]);
    expect(q.shift(CONV)?.id).toBe("a");
    expect(q.shift(CONV)?.id).toBe("b");
    expect(q.shift(CONV)).toBeNull();
  });

  it("cancels a specific item by id", () => {
    const q = createPendingQueueStore();
    q.enqueue(CONV, item("a"), USER);
    q.enqueue(CONV, item("b"), USER);
    q.enqueue(CONV, item("c"), USER);
    q.cancel(CONV, "b");
    expect(q.get(CONV).map((i) => i.id)).toEqual(["a", "c"]);
  });

  it("isolates queues per conversation", () => {
    const q = createPendingQueueStore();
    q.enqueue("x", item("a"), USER);
    q.enqueue("y", item("b"), USER);
    expect(q.get("x").map((i) => i.id)).toEqual(["a"]);
    expect(q.get("y").map((i) => i.id)).toEqual(["b"]);
  });

  it("clear empties a conversation's queue", () => {
    const q = createPendingQueueStore();
    q.enqueue(CONV, item("a"), USER);
    q.clear(CONV);
    expect(q.get(CONV)).toEqual([]);
    expect(q.shift(CONV)).toBeNull();
  });

  it("caps the queue at MAX_QUEUED_MESSAGES", () => {
    const q = createPendingQueueStore();
    for (let n = 0; n < MAX_QUEUED_MESSAGES + 5; n++) {
      q.enqueue(CONV, item(`i${n}`), USER);
    }
    expect(q.get(CONV).length).toBe(MAX_QUEUED_MESSAGES);
  });

  it("is a single-writer drain lock: only one holder at a time", () => {
    const q = createPendingQueueStore();
    expect(q.tryStartDrain(CONV)).toBe(true);
    expect(q.tryStartDrain(CONV)).toBe(false);
    q.endDrain(CONV);
    expect(q.tryStartDrain(CONV)).toBe(true);
    q.endDrain(CONV);
  });

  it("scopes the drain lock per conversation", () => {
    const q = createPendingQueueStore();
    expect(q.tryStartDrain("x")).toBe(true);
    expect(q.tryStartDrain("y")).toBe(true);
    q.endDrain("x");
    q.endDrain("y");
  });

  describe("limits in bytes", () => {
    const KIB = 1024;
    const LIMITS = { userBytes: 10 * KIB, totalBytes: 15 * KIB };
    const withFile = (id: string, bytes: number) => ({
      id,
      content: "see the file",
      attachments: [
        {
          name: "a.png",
          mimeType: "image/png",
          size: 1,
          data: "x".repeat(bytes),
        },
      ],
    });

    it("counts a user's attachments across their conversations, and leaves another user their share (fails a limit per conversation, on the text alone, or shared by everyone)", () => {
      const q = createPendingQueueStore(LIMITS);
      expect(q.enqueue("c-1", withFile("a", 6 * KIB), USER)).toBe(true);
      expect(q.enqueue("c-2", withFile("b", 6 * KIB), USER)).toBe(false);
      expect(q.get("c-2")).toEqual([]);
      expect(q.enqueue("c-3", withFile("c", 6 * KIB), OTHER)).toBe(true);
    });

    it("counts no byte of the socket that sent a message (fails a count that serializes the whole item)", () => {
      const q = createPendingQueueStore(LIMITS);
      const shownBy = {
        readyState: 1,
        send: () => {},
        buffer: "x".repeat(LIMITS.userBytes),
      };
      expect(q.enqueue(CONV, { ...item("a"), shownBy }, USER)).toBe(true);
    });

    it("holds every user to the overall limit (fails a limit per user alone)", () => {
      const q = createPendingQueueStore(LIMITS);
      expect(q.enqueue("c-1", withFile("a", 8 * KIB), USER)).toBe(true);
      expect(q.enqueue("c-2", withFile("b", 8 * KIB), OTHER)).toBe(false);
      expect(q.enqueue("c-2", withFile("b", 4 * KIB), OTHER)).toBe(true);
    });

    it.each([
      ["runs", (q: PendingQueueStore) => q.shift(CONV)],
      ["is cancelled", (q: PendingQueueStore) => q.cancel(CONV, "a")],
      ["is cleared", (q: PendingQueueStore) => q.clear(CONV)],
    ])(
      "gives the bytes of a message back once it %s (fails a count that only grows)",
      (_how, leave) => {
        const q = createPendingQueueStore(LIMITS);
        q.enqueue(CONV, withFile("a", 8 * KIB), USER);
        expect(q.enqueue("c-2", withFile("b", 8 * KIB), USER)).toBe(false);
        leave(q);
        expect(q.enqueue("c-2", withFile("b", 8 * KIB), USER)).toBe(true);
      },
    );

    it("refuses an edit that would pass the limit, and counts one that shrinks a message (fails a queue that weighs a message only when it arrives)", () => {
      const q = createPendingQueueStore(LIMITS);
      const long = "x".repeat(8 * KIB);
      q.enqueue(CONV, item("a"), USER);
      q.enqueue(CONV, item("b"), USER);
      expect(q.update(CONV, "a", long)).toBe("updated");
      expect(q.update(CONV, "b", long)).toBe("full");
      expect(q.get(CONV)[1]?.content).toBe("c-b");
      expect(q.update(CONV, "a", "short")).toBe("updated");
      expect(q.update(CONV, "b", long)).toBe("updated");
    });
  });
});
