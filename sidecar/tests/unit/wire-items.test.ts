import { describe, expect, it } from "vitest";
import type { PermissionPrompt } from "../../src/agent/permission-bus.js";
import {
  AnyServerEvent,
  type AnyServerEventType,
} from "../../src/protocol/events.js";
import { NoticeSchema } from "../../src/protocol/notices.js";
import type { ToolItem } from "../../src/protocol/tool-items.js";
import {
  buildSnapshotEvent,
  emitNotice,
} from "../../src/server/chat-events.js";
import { announceExpiry } from "../../src/server/permission-events.js";
import type { StoredMessage } from "../../src/state/types.js";
import { toolUse } from "../helpers/tool-items.js";
import { playTurn } from "../helpers/turn-events.js";

const CONVERSATION_ID = "conv-wire";
const PATCH_ITEM: ToolItem = {
  type: "file_change",
  changes: [
    {
      path: "src/a.ts",
      edit: { type: "patch", kind: "update", diff: "" },
    },
  ],
};

function snapshotOf(messages: StoredMessage[]) {
  const snapshot = buildSnapshotEvent(
    {
      conversationStore: {
        get: () => ({ messages, createdAtMs: 0, updatedAtMs: 0 }),
      },
      checkpoints: { forConversation: () => [] },
      conversationModes: {
        describe: () => ({
          conversationId: CONVERSATION_ID,
          mode: "normal",
          generationMode: "vibe",
          assistant: "builder",
        }),
      },
    },
    CONVERSATION_ID,
  );
  if (snapshot === null) throw new Error("expected a snapshot");
  return snapshot;
}

function sentWhile(act: (sent: AnyServerEventType[]) => void) {
  const sent: AnyServerEventType[] = [];
  act(sent);
  return sent;
}

const EXPIRED_NOTICE = {
  kind: "permission_expired",
  toolName: "fileChange",
  summary: "Edit file: src/a.ts",
  timestampMs: 5,
} as const;

describe("the snapshot of a conversation", () => {
  it("gives a tool call its item, read from the name and arguments the transcript keeps (fails a snapshot that sends the raw call alone)", () => {
    const { messages } = snapshotOf([
      {
        role: "tool_use",
        content: JSON.stringify({ path: "src/a.ts", kind: "update" }),
        toolName: "fileChange",
        callId: "c1",
        timestampMs: 1,
      },
      { role: "assistant", content: "done", timestampMs: 2 },
    ]);
    expect(messages[0]).toMatchObject({
      toolName: "fileChange",
      content: '{"path":"src/a.ts","kind":"update"}',
      item: PATCH_ITEM,
    });
    expect(messages[1]).not.toHaveProperty("item");
  });

  it("gives an expired request's notice the item of the tool it names, and leaves the other notices as they are (fails a notice the chat cannot draw as a call)", () => {
    const { messages } = snapshotOf([
      { role: "notice", content: "", notice: EXPIRED_NOTICE, timestampMs: 5 },
      {
        role: "notice",
        content: "",
        notice: { kind: "question_skipped", header: "Pick", timestampMs: 6 },
        timestampMs: 6,
      },
    ]);
    expect(messages[0]?.notice).toEqual({
      ...EXPIRED_NOTICE,
      item: {
        type: "file_change",
        changes: [
          { path: "", edit: { type: "patch", kind: "update", diff: "" } },
        ],
      },
    });
    expect(messages[1]?.notice).toEqual({
      kind: "question_skipped",
      header: "Pick",
      timestampMs: 6,
    });
  });
});

describe("the notices and events a request's expiry sends", () => {
  const prompt: PermissionPrompt = {
    request: {
      conversationId: CONVERSATION_ID,
      requestId: "q1",
      toolName: "fileChange",
      args: { changes: [] },
      item: PATCH_ITEM,
      summary: "Edit file: src/a.ts",
      kind: "edit",
      alwaysAsk: false,
      preview: { type: "generic", args: {} },
      ruleOptions: [],
      createdAtMs: 1,
      expiresAtMs: 2,
    },
    settledAs: "expired",
    decidedAtMs: 5,
  };

  it("tells the chat what the request was about in the event, and stores the notice as it always was (fails an event that names the tool alone, or a stored notice that grows)", () => {
    const stored: StoredMessage[] = [];
    const sent = sentWhile((into) =>
      announceExpiry(
        {
          conversationStore: {
            appendMessage: (_id, message) => stored.push(message),
          },
          chatSocketRegistry: { send: (_id, event) => into.push(event) },
        },
        prompt,
      ),
    );
    expect(sent.map((event) => AnyServerEvent.parse(event).type)).toEqual([
      "permission_expired",
      "notice",
    ]);
    expect(sent[0]).toMatchObject({ toolName: "fileChange", item: PATCH_ITEM });
    expect(stored[0]?.notice).toEqual(EXPIRED_NOTICE);
  });

  it("sends the notice live with the item the snapshot gives it (fails a live notice that differs from the one a reload shows)", () => {
    const sent = sentWhile((into) =>
      emitNotice(
        {
          conversationStore: { appendMessage: () => {} },
          chatSocketRegistry: { send: (_id, event) => into.push(event) },
        },
        CONVERSATION_ID,
        EXPIRED_NOTICE,
      ),
    );
    const [event] = sent;
    expect(event?.type).toBe("notice");
    const notice = event?.type === "notice" ? event.notice : undefined;
    expect(NoticeSchema.parse(notice)).toEqual(
      snapshotOf([
        { role: "notice", content: "", notice: EXPIRED_NOTICE, timestampMs: 5 },
      ]).messages[0]?.notice,
    );
  });
});

describe("the event a call starts with", () => {
  it("carries the item beside the provider's name and arguments (fails a start event the chat cannot draw)", () => {
    const sent: AnyServerEventType[] = [];
    playTurn([toolUse("c1", "Bash", { command: "ls" })], undefined, (event) =>
      sent.push(event),
    );
    expect(sent).toMatchObject([
      {
        type: "tool_call_start",
        toolName: "Bash",
        args: { command: "ls" },
        item: { type: "command", command: "ls" },
      },
    ]);
  });
});
