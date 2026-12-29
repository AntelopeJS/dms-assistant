import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type WebSocket from "ws";
import { CLAUDE_FIXTURE } from "../helpers/provider-fixtures.js";
import {
  createCollector,
  isTerminal,
  openChat,
  requireValue,
  sendHello,
  sendUserMessage,
  sendWire,
  startWsHarness,
  waitForHandled,
  type WireCollector,
  type WsHarness,
} from "../helpers/ws-harness.js";

const CONVERSATION_ID = "conv-queue";
const WAIT_TIMEOUT_MS = 10_000;
const TEST_TIMEOUT_MS = 30_000;
const NOTES = {
  name: "notes.txt",
  mimeType: "text/plain",
  size: 5,
  data: Buffer.from("hello").toString("base64"),
};

let harness: WsHarness | undefined;
let client: WebSocket | undefined;

afterEach(async () => {
  client?.close();
  await harness?.close();
  harness = undefined;
  CLAUDE_FIXTURE.reset();
});

/** Stops the sidecar as its shutdown does, then starts one over the same files. */
async function restart(): Promise<WireCollector> {
  const resumeDir = harness?.tmpDir;
  client?.close();
  await harness?.stop();
  return start(resumeDir);
}

async function start(resumeDir?: string): Promise<WireCollector> {
  harness = await startWsHarness({ provider: "claude", resumeDir });
  client = await openChat(harness.port);
  const frames = createCollector(client, WAIT_TIMEOUT_MS);
  sendHello(client, CONVERSATION_ID);
  return frames;
}

async function queueOnArrival(frames: WireCollector) {
  const state = await frames.next((e) => e.type === "queue_state");
  return state.items?.map((item) => item.content);
}

function queue(id: string, content: string, attachments?: [typeof NOTES]) {
  sendWire(requireValue(client), {
    type: "queue_enqueue",
    conversationId: CONVERSATION_ID,
    item: { id, content, attachments },
  });
}

async function textsUnder(folder: string): Promise<string> {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  const files = entries.filter((entry) => entry.isFile());
  const texts = files.map((file) =>
    readFile(join(file.parentPath, file.name), "utf8"),
  );
  return (await Promise.all(texts)).join("\n");
}

describe("messages queued when the sidecar restarts", () => {
  it(
    "are still queued, as the person left them, then run once (fails a queue kept in memory, one saved only when a message is added, and one that keeps a message that ran)",
    async () => {
      CLAUDE_FIXTURE.use("permission");
      const before = await start();
      const chat = requireValue(client);
      sendUserMessage(chat, CONVERSATION_ID, "build the page");
      await before.next((e) => e.type === "permission_request");
      queue("a", "then the tests", [NOTES]);
      queue("b", "then the docs");
      queue("c", "never mind");
      const target = { conversationId: CONVERSATION_ID };
      sendWire(chat, { type: "queue_move", ...target, id: "b", toIndex: 0 });
      sendWire(chat, { type: "queue_cancel", ...target, id: "c" });
      sendWire(chat, {
        type: "queue_update",
        ...target,
        id: "a",
        content: "then the unit tests",
      });
      await before.next(
        (e) =>
          e.type === "queue_state" &&
          e.items?.at(-1)?.content === "then the unit tests",
      );

      CLAUDE_FIXTURE.use("simple");
      const after = await restart();
      expect(await queueOnArrival(after)).toEqual([
        "then the docs",
        "then the unit tests",
      ]);
      const { pendingQueue } = requireValue(harness?.bridge.services);
      expect(pendingQueue.get(CONVERSATION_ID)[1]?.attachments).toEqual([
        NOTES,
      ]);

      sendUserMessage(requireValue(client), CONVERSATION_ID, "go on");
      await expect
        .poll(() => after.events.filter(isTerminal).length, {
          timeout: WAIT_TIMEOUT_MS,
        })
        .toBe(3);
      const asked = harness?.conversationStore
        .get(CONVERSATION_ID)
        ?.messages.filter((message) => message.role === "user")
        .map((message) => message.content);
      expect(asked).toEqual([
        "build the page",
        "go on",
        "then the docs",
        "then the unit tests",
      ]);

      expect(await queueOnArrival(await restart())).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "leave the disk with the conversation the person deletes (fails a file that keeps them)",
    async () => {
      CLAUDE_FIXTURE.use("permission");
      const before = await start();
      sendUserMessage(requireValue(client), CONVERSATION_ID, "build the page");
      await before.next((e) => e.type === "permission_request");
      queue("a", "then the tests");
      await before.next(
        (e) => e.type === "queue_state" && e.items?.length === 1,
      );
      const { bridge, tmpDir, stop } = requireValue(harness);
      await bridge.services?.pendingQueue.flush();
      expect(await textsUnder(tmpDir)).toContain("then the tests");

      sendWire(requireValue(client), {
        type: "delete_conversation",
        conversationId: CONVERSATION_ID,
      });
      await waitForHandled(requireValue(client), before);

      await stop();
      expect(await textsUnder(tmpDir)).not.toContain("then the tests");
    },
    TEST_TIMEOUT_MS,
  );
});
