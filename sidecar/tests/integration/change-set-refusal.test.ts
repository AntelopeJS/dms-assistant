import { afterEach, describe, expect, it } from "vitest";
import { UNKNOWN_CHANGE_SET_MESSAGE } from "../../src/checkpoints/checkpoints.js";
import {
  createCollector,
  developmentOwner,
  openChat,
  sendHello,
  sendWire,
  startWsHarness,
  type WsHarness,
} from "../helpers/ws-harness.js";

const CONVERSATION_ID = "conv-change-set-refusal";
const WAIT_TIMEOUT_MS = 20_000;
const TEST_TIMEOUT_MS = 30_000;

let harness: WsHarness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

describe("a refused change set action", () => {
  it(
    "names the change set it refused, so the chat does not show it as a stopped turn (fails an error that carries no change set id)",
    async () => {
      harness = await startWsHarness({ provider: "claude", withProject: true });
      const client = await openChat(harness.port);
      const collector = createCollector(client, WAIT_TIMEOUT_MS);
      sendHello(client, CONVERSATION_ID);
      sendWire(client, {
        type: "change_set_action",
        conversationId: CONVERSATION_ID,
        changeSetId: "cs-missing",
        action: "redo",
      });
      const refusal = await collector.next((e) => e.type === "run_error");
      expect(refusal).toMatchObject({
        conversationId: CONVERSATION_ID,
        error: UNKNOWN_CHANGE_SET_MESSAGE,
        changeSetId: "cs-missing",
      });
      client.close();
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "names the change set when the conversation is another person's (fails a refusal the chat takes for the end of its turn)",
    async () => {
      harness = await startWsHarness({ provider: "claude", withProject: true });
      harness.conversationStore.appendMessage(CONVERSATION_ID, {
        role: "user",
        content: "Dana's request",
        timestampMs: Date.now(),
      });
      harness.conversationStore.claim(CONVERSATION_ID, "u-dana");
      const client = await openChat(harness.port);
      const collector = createCollector(client, WAIT_TIMEOUT_MS);
      sendWire(client, {
        type: "actor",
        ...developmentOwner("u-camille", "Camille"),
      });
      sendWire(client, {
        type: "change_set_action",
        conversationId: CONVERSATION_ID,
        changeSetId: "cs-of-dana",
        action: "undo",
      });
      const refusal = await collector.next((e) => e.type === "run_error");
      expect(refusal).toMatchObject({
        conversationId: CONVERSATION_ID,
        error: "This conversation belongs to someone else.",
        changeSetId: "cs-of-dana",
      });
      client.close();
    },
    TEST_TIMEOUT_MS,
  );
});
