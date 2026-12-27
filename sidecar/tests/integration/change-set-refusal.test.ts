import { afterEach, describe, expect, it } from "vitest";
import { UNKNOWN_CHANGE_SET_MESSAGE } from "../../src/checkpoints/checkpoints.js";
import {
  createCollector,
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
});
