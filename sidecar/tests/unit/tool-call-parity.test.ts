import { describe, expect, it } from "vitest";
import { createEditTracker } from "../../src/agent/edit-tracker.js";
import { createHeldCalls } from "../../src/agent/held-calls.js";
import {
  isLiveReadItem,
  isMutatingItem,
  isReadOnlyItem,
  permissionKindOf,
  toolSourceOf,
} from "../../src/agent/item-kinds.js";
import type { PendingRequest } from "../../src/agent/permission-bus.js";
import type { RunnerEvent } from "../../src/agent/runner-events.js";
import { buildActivityRecords } from "../../src/audit/activity.js";
import { diffFromArgs } from "../../src/audit/activity-query.js";
import { messageToEvents } from "../../src/providers/claude/adapter.js";
import { createCodexAdapter } from "../../src/providers/codex/adapter.js";
import { createCodexPermissionHandler } from "../../src/providers/codex/permissions.js";
import { buildSnapshotEvent } from "../../src/server/chat-events.js";
import { startTurnProgress } from "../../src/server/turn-progress.js";
import { createTurnRegistry } from "../../src/server/turn-registry.js";
import {
  handleTurnEvent,
  type TurnEventServices,
} from "../../src/server/turns.js";
import type {
  ConversationSnapshotEventType,
  RunProgressEventType,
} from "../../src/protocol/events.js";
import type { JsonValue } from "../../src/protocol/json.js";
import type { ToolItem } from "../../src/protocol/tool-items.js";
import type { StoredMessage } from "../../src/state/types.js";
import { createTestBus } from "../helpers/permission-bus.js";
import {
  readClaudeStream,
  readCodexInbound,
  recordedProjectRoot,
} from "../helpers/tool-call-fixtures.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";

const CONVERSATION_ID = "conv-parity";
const SNAPSHOT = "__snapshots__/tool-call-parity.json";
/** What the chat is sent about the same calls, read by the chat's own parity test. */
const WIRE_SNAPSHOT = "__snapshots__/tool-call-wire.json";
const CLAUDE_STREAM = "tool-calls.json";
const CODEX_TURNS = [
  "q1-readonly-write-escalation.jsonl",
  "q1b-readonly-command-no-write.jsonl",
  "q2-interrupt-mid-tool.jsonl",
  "recette-2-file-edit.jsonl",
  "recette-3-command-denied.jsonl",
  "recette-4-accept-for-session.jsonl",
  "recette-5-safe-mode.jsonl",
  "recette-plan-todo.jsonl",
  "synthetic-mcp-tool-call.jsonl",
];
const PROMPT_TIMEOUT_MS = 20;

interface Replayed {
  events: RunnerEvent[];
  prompts: PendingRequest[];
}

async function replayCodex(name: string, root: string): Promise<Replayed> {
  const adapter = createCodexAdapter();
  const { bus, prompts } = createTestBus({
    timeoutMs: PROMPT_TIMEOUT_MS,
    policy: { hostProjectRoot: root },
  });
  const handler = createCodexPermissionHandler({
    conversationId: CONVERSATION_ID,
    permissionBus: bus,
    getSettings: () => TURN_SETTINGS,
    getChanges: (itemId) => adapter.getChanges(itemId),
    hostProjectRoot: root,
    moduleRoots: [],
    getPendingMcpCalls: () => adapter.pendingMcpCalls(),
  });
  const events: RunnerEvent[] = [];
  for (const frame of readCodexInbound(name)) {
    if (frame.id === undefined) {
      events.push(...adapter.handle(frame));
    } else {
      await handler.handle({ ...frame, id: frame.id });
    }
  }
  return { events, prompts };
}

interface PlayedTurn {
  stored: StoredMessage[];
  editedFiles: string[];
  mutatingCallIds: string[];
  builderOps: number;
}

function playTurn(events: readonly RunnerEvent[]): PlayedTurn {
  const turns = createTurnRegistry();
  const turn = turns.begin({
    conversationId: CONVERSATION_ID,
    request: "Parity",
    isAutoFix: false,
    checkpoint: { ready: async () => {}, finish: async () => null },
  });
  const stored: StoredMessage[] = [];
  const editTracker = createEditTracker();
  const ignore = () => {};
  const services: TurnEventServices = {
    turns,
    editTracker,
    heldCalls: createHeldCalls(),
    conversationStore: {
      get: () => null,
      appendMessage: (_id, message) => {
        stored.push(message);
      },
      patchMessages: (_id, matches, patch) => {
        for (const message of stored) {
          if (matches(message)) Object.assign(message, patch);
        }
      },
    },
    callAudit: { lookup: () => undefined },
    chatSocketRegistry: { send: ignore },
    liveTurns: { append: ignore, end: ignore },
    permissionBus: { cancelCall: ignore, cancelConversation: ignore },
    questionBus: { cancelCall: ignore, cancelConversation: ignore },
  };
  for (const event of events) {
    if (event.type !== "done")
      handleTurnEvent(services, CONVERSATION_ID, event);
  }
  return {
    stored,
    editedFiles: editTracker.getEditedFiles(CONVERSATION_ID),
    mutatingCallIds: [...turn.mutatingCallIds],
    builderOps: turn.builderOps,
  };
}

interface Call {
  callId: string;
  toolName: string;
  args: JsonValue;
  item: ToolItem;
}

function callsOf(events: readonly RunnerEvent[]): Call[] {
  return events.flatMap((event) =>
    event.type === "tool_use"
      ? [
          {
            callId: event.callId,
            toolName: event.toolName,
            args: event.args,
            item: event.item,
          },
        ]
      : [],
  );
}

function classify(call: Call) {
  return {
    callId: call.callId,
    kind: permissionKindOf(call.item),
    readOnly: isReadOnlyItem(call.item),
    mutating: isMutatingItem(call.item),
    liveRead: isLiveReadItem(call.item),
    source: toolSourceOf(call.item),
  };
}

function promptOf(prompt: PendingRequest) {
  return {
    callId: prompt.callId,
    summary: prompt.summary,
    kind: prompt.kind,
    alwaysAsk: prompt.alwaysAsk,
    preview: prompt.preview,
    ruleOptions: prompt.ruleOptions,
  };
}

/** Every call through the permission bus, as the chat's approval card gets it. */
async function promptsFor(calls: readonly Call[], root: string) {
  const { bus, prompts } = createTestBus({
    timeoutMs: PROMPT_TIMEOUT_MS,
    policy: { hostProjectRoot: root },
  });
  await Promise.all(
    calls.map((call) =>
      bus.requestPermission({
        conversationId: CONVERSATION_ID,
        toolName: call.toolName,
        args: call.args,
        item: call.item,
        callId: call.callId,
      }),
    ),
  );
  return sortedPrompts(prompts);
}

function sortedPrompts(prompts: readonly PendingRequest[]) {
  return prompts
    .map(promptOf)
    .sort((a, b) => (a.callId ?? "").localeCompare(b.callId ?? ""));
}

function auditOf(stored: StoredMessage[], root: string) {
  const records = buildActivityRecords({
    entries: [
      {
        id: CONVERSATION_ID,
        title: "Parity",
        conversation: { messages: stored, createdAtMs: 0, updatedAtMs: 0 },
      },
    ],
    changeSets: [],
    pending: [],
    running: new Set(),
    hostProjectRoot: root,
  });
  return records
    .map((record) => ({
      id: record.id,
      target: record.target,
      kind: record.kind,
      isReadOnly: record.isReadOnly,
      allowedBy: record.allowedBy,
      result: record.result,
      category: record.category,
      diff: diffFromArgs(record),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function turnOf(played: PlayedTurn) {
  return {
    stored: played.stored.map((message) => ({
      role: message.role,
      callId: message.callId,
      status: message.status,
      outcome: message.outcome,
      allowedBy: message.allowedBy,
    })),
    editedFiles: played.editedFiles,
    mutatingCallIds: played.mutatingCallIds,
    builderOps: played.builderOps,
  };
}

async function providerParity(events: RunnerEvent[], root: string) {
  const calls = callsOf(events);
  const played = playTurn(events);
  return {
    calls: calls.map(classify),
    prompts: await promptsFor(calls, root),
    turn: turnOf(played),
    audit: auditOf(played.stored, root),
  };
}

async function codexParity(name: string, root: string) {
  const replayed = await replayCodex(name, root);
  return {
    dump: name,
    ...(await providerParity(replayed.events, root)),
    approvals: sortedPrompts(replayed.prompts),
  };
}

async function parityReport(root: string) {
  return {
    claude: await providerParity(
      readClaudeStream(CLAUDE_STREAM).flatMap((m) => [...messageToEvents(m)]),
      root,
    ),
    codex: await Promise.all(
      CODEX_TURNS.map((name) => codexParity(name, root)),
    ),
  };
}

function snapshotMessages(stored: StoredMessage[]) {
  const snapshot: ConversationSnapshotEventType | null = buildSnapshotEvent(
    {
      conversationStore: {
        get: () => ({ messages: stored, createdAtMs: 0, updatedAtMs: 0 }),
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
  return (snapshot?.messages ?? []).map((message) => ({
    ...message,
    timestampMs: 0,
  }));
}

function progressOf(events: readonly RunnerEvent[]): RunProgressEventType[] {
  const sent: RunProgressEventType[] = [];
  const progress = startTurnProgress({
    conversationId: CONVERSATION_ID,
    send: (event) => sent.push(event),
    now: () => 0,
  });
  for (const event of events) progress.observe(event);
  progress.stop();
  return sent;
}

function wirePrompt(prompt: PendingRequest) {
  return {
    ...prompt,
    requestId: prompt.callId ?? "",
    createdAtMs: 0,
    expiresAtMs: 0,
  };
}

async function wirePrompts(calls: readonly Call[], root: string) {
  const { bus, prompts } = createTestBus({
    timeoutMs: PROMPT_TIMEOUT_MS,
    policy: { hostProjectRoot: root },
  });
  await Promise.all(
    calls.map((call) =>
      bus.requestPermission({
        conversationId: CONVERSATION_ID,
        toolName: call.toolName,
        args: call.args,
        item: call.item,
        callId: call.callId,
      }),
    ),
  );
  return prompts
    .map(wirePrompt)
    .sort((a, b) => a.requestId.localeCompare(b.requestId));
}

async function providerWire(events: RunnerEvent[], root: string) {
  return {
    messages: snapshotMessages(playTurn(events).stored),
    progress: progressOf(events),
    prompts: await wirePrompts(callsOf(events), root),
  };
}

async function wireReport(root: string) {
  const codex = await Promise.all(
    CODEX_TURNS.map(async (name) => {
      const replayed = await replayCodex(name, root);
      return {
        dump: name,
        ...(await providerWire(replayed.events, root)),
        approvals: replayed.prompts
          .map(wirePrompt)
          .sort((a, b) => a.requestId.localeCompare(b.requestId)),
      };
    }),
  );
  return {
    claude: await providerWire(
      readClaudeStream(CLAUDE_STREAM).flatMap((m) => [...messageToEvents(m)]),
      root,
    ),
    codex,
  };
}

/** A path under the project folder, as the report's JSON text spells it. */
const ROOT_PATH = /<root>[^\s"']*/g;
const ESCAPED_BACKSLASH = "\\\\";

/**
 * The report with the project folder named `<root>` and the paths under it
 * written with `/`, so the snapshot reads the same on every platform. Only
 * those paths change: a backslash inside an argument stays as it is.
 */
function withoutRoot(report: string, root: string): string {
  return report
    .replaceAll(JSON.stringify(root).slice(1, -1), "<root>")
    .replace(ROOT_PATH, (path) => path.replaceAll(ESCAPED_BACKSLASH, "/"));
}

describe("tool call parity", () => {
  it("decides every recorded Claude and Codex call as before", async () => {
    const root = recordedProjectRoot();
    const report = JSON.stringify(await parityReport(root), null, 2);
    await expect(withoutRoot(report, root)).toMatchFileSnapshot(SNAPSHOT);
  });

  it("sends the chat what it draws each recorded call from", async () => {
    const root = recordedProjectRoot();
    const report = JSON.stringify(await wireReport(root), null, 2);
    await expect(withoutRoot(report, root)).toMatchFileSnapshot(WIRE_SNAPSHOT);
  });
});
