import { afterEach, describe, expect, it } from "vitest";
import type WebSocket from "ws";
import { z } from "zod";
import { ConversationOriginSchema } from "../../src/protocol/conversation-summary.js";
import type { ConversationOrigin } from "../../src/state/types.js";
import {
  CLAUDE_FIXTURE,
  CODEX_FIXTURE,
  codexScript,
} from "../helpers/provider-fixtures.js";
import {
  callApi,
  createCollector,
  developmentOwner,
  isTerminal,
  openChat,
  sendHello,
  sendWire,
  startWsHarness,
  type WireCollector,
  type WsHarness,
} from "../helpers/ws-harness.js";

const WAIT_MS = 10_000;
const TEST_TIMEOUT_MS = WAIT_MS * 3;
const ADA = developmentOwner("u-ada", "Ada");
const UNATTENDED = {
  ...ADA,
  runPolicy: { maxScope: "read", isUnattended: true },
};
const WEEKLY: ConversationOrigin = {
  kind: "scheduled",
  promptId: "p-weekly",
  promptName: "Weekly sales",
};
const OTHER: ConversationOrigin = {
  kind: "saved",
  promptId: "p-other",
  promptName: "Other",
};

/** What a test adds to a `user_message`: the bridge's origin, or a field it should have stripped. */
interface MessageExtras {
  origin?: ConversationOrigin;
  savedPromptId?: string;
}

const OriginsSchema = z.object({
  conversations: z.array(
    z.looseObject({
      id: z.string(),
      origin: ConversationOriginSchema.optional(),
    }),
  ),
});

const ActivityPageSchema = z.object({
  results: z.array(
    z.looseObject({
      tool: z.string(),
      allowedBy: z.string(),
      result: z.string(),
      target: z.string(),
      category: z.array(z.string()),
    }),
  ),
});

async function activity(running: WsHarness, query = "") {
  const response = await callApi(running.port, `/activity${query}`);
  return ActivityPageSchema.parse(await response.json()).results;
}

interface Chat {
  socket: WebSocket;
  frames: WireCollector;
}

let harness: WsHarness | undefined;
let sockets: WebSocket[] = [];

afterEach(async () => {
  for (const socket of sockets) socket.close();
  sockets = [];
  await harness?.close();
  harness = undefined;
  CLAUDE_FIXTURE.reset();
  CODEX_FIXTURE.reset();
});

async function connect(
  running: WsHarness,
  actor: typeof ADA | typeof UNATTENDED,
): Promise<Chat> {
  const socket = await openChat(running.port);
  sockets.push(socket);
  const chat = { socket, frames: createCollector(socket, WAIT_MS) };
  sendWire(socket, { type: "actor", ...actor });
  return chat;
}

async function sendTurn(
  chat: Chat,
  conversationId: string,
  extra: MessageExtras = {},
): Promise<string> {
  const frames = createCollector(chat.socket, WAIT_MS);
  sendWire(chat.socket, {
    type: "user_message",
    conversationId,
    content: "How did sales go?",
    ...extra,
  });
  const end = await frames.next(
    (e) => isTerminal(e) && e.conversationId === conversationId,
  );
  return end.type;
}

describe("an unattended run", () => {
  it(
    "denies a permission request at once, recorded as auto_denied, and shows no card (fails a sidecar that waits for an answer nobody gives)",
    async () => {
      CLAUDE_FIXTURE.use("permission");
      harness = await startWsHarness({ provider: CLAUDE_FIXTURE.name });
      const run = await connect(harness, UNATTENDED);
      sendHello(run.socket, "c-permission");
      expect(await sendTurn(run, "c-permission")).toBe("run_done");
      expect(
        run.frames.events.filter((e) => e.type === "permission_request"),
      ).toEqual([]);
      const decided = harness.conversationStore
        .get("c-permission")
        ?.messages.filter((m) => m.allowedBy !== undefined)
        .map((m) => m.allowedBy);
      expect(decided).toEqual(["auto_denied"]);
      expect(await activity(harness)).toEqual([
        expect.objectContaining({
          allowedBy: "auto_denied",
          result: "denied",
          category: ["denied"],
        }),
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "answers a question with no answer at once and shows no card (fails a sidecar that leaves the turn waiting for the question's timeout)",
    async () => {
      CODEX_FIXTURE.use("simple");
      process.env.MOCK_CODEX_SCRIPT = codexScript("mcp-ask-user.jsonl");
      harness = await startWsHarness({ provider: CODEX_FIXTURE.name });
      const run = await connect(harness, UNATTENDED);
      sendHello(run.socket, "c-question");
      expect(await sendTurn(run, "c-question")).toBe("run_done");
      expect(
        run.frames.events.filter((e) => e.type === "ask_question"),
      ).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});

describe("a conversation's origin", () => {
  it(
    "is the saved prompt of the first message that carries one, on the list and the snapshot, and a later one never replaces it (fails a store that keeps the latest origin, or a list that drops it)",
    async () => {
      CLAUDE_FIXTURE.use("simple");
      harness = await startWsHarness({ provider: CLAUDE_FIXTURE.name });
      const ada = await connect(harness, ADA);
      sendHello(ada.socket, "c-plain");
      expect(await sendTurn(ada, "c-plain")).toBe("run_done");
      sendHello(ada.socket, "c-weekly");
      expect(await sendTurn(ada, "c-weekly", { origin: WEEKLY })).toBe(
        "run_done",
      );
      expect(await sendTurn(ada, "c-weekly", { origin: OTHER })).toBe(
        "run_done",
      );
      const frames = createCollector(ada.socket, WAIT_MS);
      sendWire(ada.socket, { type: "list_conversations" });
      const list = await frames.next((e) => e.type === "conversation_list");
      const origins = Object.fromEntries(
        OriginsSchema.parse(list).conversations.map((c) => [c.id, c.origin]),
      );
      expect(origins).toEqual({ "c-plain": undefined, "c-weekly": WEEKLY });
      sendHello(ada.socket, "c-weekly");
      const snapshot = await frames.next(
        (e) => e.type === "conversation_snapshot",
      );
      expect(snapshot.origin).toEqual(WEEKLY);
      expect(await activity(harness, "?category=prompt_runs")).toEqual([
        expect.objectContaining({
          tool: "RunSavedPrompt",
          target: "Weekly sales",
          allowedBy: "scheduled",
          result: "done",
        }),
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "runs a message that names a savedPromptId the backend did not strip, without taking it for an origin (fails a schema that refuses the message, or reads the id as an origin)",
    async () => {
      CLAUDE_FIXTURE.use("simple");
      harness = await startWsHarness({ provider: CLAUDE_FIXTURE.name });
      const ada = await connect(harness, ADA);
      sendHello(ada.socket, "c-id");
      expect(await sendTurn(ada, "c-id", { savedPromptId: "p-weekly" })).toBe(
        "run_done",
      );
      expect(harness.conversationStore.get("c-id")?.origin).toBeUndefined();
    },
    TEST_TIMEOUT_MS,
  );
});
