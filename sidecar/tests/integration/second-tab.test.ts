import { afterEach, describe, expect, it } from "vitest";
import type WebSocket from "ws";
import { CLAUDE_FIXTURE } from "../helpers/provider-fixtures.js";
import {
  createCollector,
  developmentOwner,
  openChat,
  requireValue,
  sendHello,
  sendUserMessage,
  sendWire,
  startWsHarness,
  waitForHandled,
  type WsHarness,
} from "../helpers/ws-harness.js";

const WAIT_MS = 5_000;
const TEST_TIMEOUT_MS = WAIT_MS * 3;
const CONVERSATION_ID = "conv-two-tabs";

let harness: WsHarness | undefined;
let sockets: WebSocket[] = [];

async function openTab(running: WsHarness) {
  const socket = await openChat(running.port);
  sockets.push(socket);
  const frames = createCollector(socket, WAIT_MS);
  sendWire(socket, { type: "actor", ...developmentOwner("u1", "Camille") });
  sendHello(socket, CONVERSATION_ID);
  await waitForHandled(socket, frames);
  return { socket, frames };
}

describe("a second tab on the same conversation", () => {
  afterEach(async () => {
    for (const socket of sockets) socket.close();
    sockets = [];
    CLAUDE_FIXTURE.reset();
    await harness?.close();
    harness = undefined;
  });

  it(
    "shows the message sent from the first one, which gets no copy of it (fails an answer with no question, or an echo to every tab)",
    async () => {
      CLAUDE_FIXTURE.use("plain");
      harness = await startWsHarness({ provider: CLAUDE_FIXTURE.name });
      const first = await openTab(harness);
      const second = await openTab(harness);
      sendUserMessage(first.socket, CONVERSATION_ID, "list the pages");
      await second.frames.next((msg) => msg.type === "run_done");
      await first.frames.next((msg) => msg.type === "run_done");
      const echoesOf = (tab: typeof first) =>
        tab.frames.events
          .filter((msg) => msg.type === "user_message_echo")
          .map((msg) => msg.content);
      expect(echoesOf(second)).toEqual(["list the pages"]);
      expect(echoesOf(first)).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "drops a question answered in the first one (fails a card nobody can answer any more)",
    async () => {
      harness = await startWsHarness({ provider: CLAUDE_FIXTURE.name });
      const first = await openTab(harness);
      const second = await openTab(harness);
      const { questionBus } = requireValue(harness.bridge.services);
      const answered = questionBus.requestQuestion({
        conversationId: CONVERSATION_ID,
        questions: [
          {
            header: "Size",
            question: "Which size?",
            options: [
              { label: "Small", description: "" },
              { label: "Large", description: "" },
            ],
          },
        ],
      });
      const asked = await first.frames.next(
        (msg) => msg.type === "ask_question",
      );
      sendWire(first.socket, {
        type: "question_response",
        conversationId: CONVERSATION_ID,
        requestId: asked.requestId,
        answers: ["Small"],
      });
      expect((await answered)?.answers).toEqual(["Small"]);
      const dropped = await second.frames.next(
        (msg) => msg.type === "question_expired",
      );
      expect(dropped.requestId).toBe(asked.requestId);
    },
    TEST_TIMEOUT_MS,
  );
});
