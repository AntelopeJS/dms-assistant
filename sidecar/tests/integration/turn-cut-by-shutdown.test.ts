import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type WebSocket from "ws";
import { TURN_RESTARTED_MESSAGE } from "../../src/constants/agent.js";
import { createConversationStore } from "../../src/state/conversations.js";
import { createStore } from "../../src/state/store.js";
import type { StoredMessage } from "../../src/state/types.js";
import {
  CLAUDE_FIXTURE,
  PROVIDER_FIXTURES,
} from "../helpers/provider-fixtures.js";
import {
  createCollector,
  STATE_FILE,
  openChat,
  requireValue,
  sendHello,
  sendUserMessage,
  sendWire,
  startWsHarness,
  type WsHarness,
} from "../helpers/ws-harness.js";
import { setBuilderAvailable } from "../../src/builder/capability.js";

const CONVERSATION_ID = "conv-cut-by-shutdown";
const QUESTION = "Count from 1 to 40";
const WAIT_TIMEOUT_MS = 20_000;
const TEST_TIMEOUT_MS = 30_000;

async function readPersisted(tmpDir: string): Promise<StoredMessage[]> {
  const store = createConversationStore({
    store: createStore({ filePath: join(tmpDir, STATE_FILE) }),
  });
  await store.loadFromDisk();
  return store.get(CONVERSATION_ID)?.messages ?? [];
}

function visibleTranscript(messages: StoredMessage[]): StoredMessage[] {
  return messages.filter((message) => message.role !== "permission");
}

beforeAll(() => {
  setBuilderAvailable(false);
});

describe.each(PROVIDER_FIXTURES)(
  "a turn cut short by a shutdown on $name",
  (fixture) => {
    let harness: WsHarness | undefined;
    let client: WebSocket | undefined;

    afterEach(async () => {
      client?.close();
      client = undefined;
      fixture.reset();
      await harness?.close();
      harness = undefined;
    });

    it(
      "leaves a retryable reason after the question once the stores are flushed",
      async () => {
        fixture.use("permission");
        harness = await startWsHarness({ provider: fixture.name });
        client = await openChat(harness.port);
        const events = createCollector(client, WAIT_TIMEOUT_MS);
        sendHello(client, CONVERSATION_ID);
        sendUserMessage(client, CONVERSATION_ID, QUESTION);
        await events.next((event) => event.type === "permission_request");

        const stopping = harness.shutdown();
        client.close();
        await stopping;

        const transcript = visibleTranscript(
          await readPersisted(harness.tmpDir),
        );
        expect(transcript[0]).toMatchObject({
          role: "user",
          content: QUESTION,
        });
        expect(transcript.at(-1)).toMatchObject({
          role: "error",
          content: TURN_RESTARTED_MESSAGE,
          isRetryable: true,
        });
      },
      TEST_TIMEOUT_MS,
    );
  },
);

describe("a turn that changed files, cut short by a shutdown", () => {
  let harness: WsHarness | undefined;

  afterEach(async () => {
    CLAUDE_FIXTURE.reset();
    await harness?.close();
    harness = undefined;
  });

  it(
    "has its change set on disk, and its queued follow-up does not start (fails a shutdown that ends before the turn recorded what it changed)",
    async () => {
      process.env.MOCK_CLAUDE = "1";
      process.env.MOCK_CLAUDE_SCRIPT = resolve(
        import.meta.dirname,
        "../fixtures/mock-claude/scripts/edit-file.json",
      );
      harness = await startWsHarness({ provider: "claude", withProject: true });
      const services = requireValue(harness.bridge.services);
      const client = await openChat(harness.port);
      const events = createCollector(client, WAIT_TIMEOUT_MS);
      sendHello(client, CONVERSATION_ID);
      sendUserMessage(client, CONVERSATION_ID, QUESTION);
      await events.next((event) => event.type === "permission_request");
      await mkdir(harness.projectRoot, { recursive: true });
      await writeFile(join(harness.projectRoot, "written.txt"), "by the turn");
      sendWire(client, {
        type: "queue_enqueue",
        conversationId: CONVERSATION_ID,
        item: { id: "item-1", content: "and then this" },
      });
      await events.next(
        (event) => event.type === "queue_state" && event.items?.length === 1,
      );

      await harness.shutdown();

      const stored = await readFile(
        join(
          harness.projectRoot,
          "node_modules/.cache/dms-assistant/change-sets.json",
        ),
        "utf8",
      );
      expect(JSON.parse(stored)).toMatchObject({
        changeSets: [{ title: QUESTION, files: [{ path: "written.txt" }] }],
      });
      await services.pendingQueue.whenDrained(CONVERSATION_ID);
      await harness.conversationStore.flush();
      const transcript = await readPersisted(harness.tmpDir);
      expect(
        transcript.filter((message) => message.role === "user"),
      ).toMatchObject([{ content: QUESTION }]);
      expect(
        transcript.filter((message) => message.role === "change_set"),
      ).toHaveLength(1);
    },
    TEST_TIMEOUT_MS,
  );
});
