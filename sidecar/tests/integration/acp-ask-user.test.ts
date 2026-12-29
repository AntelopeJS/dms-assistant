import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type WebSocket from "ws";
import {
  readAcpTrace,
  resetMockAcp,
  sentTo,
  traceAcpInto,
  useMockAcp,
} from "../helpers/acp-fixtures.js";
import {
  createCollector,
  openChat,
  sendHello,
  sendUserMessage,
  sendWire,
  startWsHarness,
  type WsHarness,
} from "../helpers/ws-harness.js";

const CONVERSATION_ID = "conv-acp-ask-user";
const WAIT_TIMEOUT_MS = 20_000;
const TEST_TIMEOUT_MS = 40_000;

let dir: string;
let harness: WsHarness | undefined;
let client: WebSocket | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dms-assistant-acp-ask-user-"));
});

afterEach(async () => {
  client?.close();
  client = undefined;
  resetMockAcp();
  await harness?.close();
  harness = undefined;
  await rm(dir, { recursive: true, force: true });
});

it(
  "shows Gemini CLI's question on a card and gives it the answer, with no permission card before it (fails a server that offers Gemini `ask_user`, which it hides, or a handler that asks whether the agent may ask)",
  async () => {
    const trace = join(dir, "trace.jsonl");
    traceAcpInto(trace);
    useMockAcp();
    harness = await startWsHarness({ provider: "gemini", withProject: true });
    client = await openChat(harness.port);
    const collector = createCollector(client, WAIT_TIMEOUT_MS);
    sendHello(client, CONVERSATION_ID);
    sendUserMessage(client, CONVERSATION_ID, "Pick a colour");

    const shown = await collector.next(
      (e) =>
        e.type === "ask_question" ||
        e.type === "permission_request" ||
        e.type === "run_done",
    );
    expect(shown).toMatchObject({
      type: "ask_question",
      questions: [{ question: "Which colour?" }],
    });
    sendWire(client, {
      type: "question_response",
      conversationId: CONVERSATION_ID,
      requestId: String(shown.requestId),
      answers: ["Blue"],
      skipped: [false],
    });

    const ended = await collector.next((e) => e.type === "tool_call_end");
    expect(JSON.stringify(ended.result)).toContain("Colour: Blue");
    await collector.next((e) => e.type === "run_done");
    expect(
      collector.events.find((e) => e.type === "tool_call_start"),
    ).toMatchObject({
      callId: ended.callId,
      item: { type: "mcp_tool", server: "dms-assistant", tool: "ask_user" },
    });
    const [prompt] = sentTo(readAcpTrace(trace), "session/prompt");
    expect(JSON.stringify(prompt)).toContain("ask_question");
  },
  TEST_TIMEOUT_MS,
);
