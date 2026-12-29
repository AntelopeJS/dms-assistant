import { describe, expect, it } from "vitest";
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
import { CODEX_APPROVAL_DECISIONS } from "../../src/constants/codex.js";
import { PERMISSION_DECISIONS } from "../../src/constants/permissions.js";
import type { PermissionDecisionValue } from "../../src/protocol/messages.js";
import { messageToEvents } from "../../src/providers/claude/adapter.js";
import { createCodexAdapter } from "../../src/providers/codex/adapter.js";
import { createCodexPermissionHandler } from "../../src/providers/codex/permissions.js";
import { buildSnapshotEvent } from "../../src/server/chat-events.js";
import { startTurnProgress } from "../../src/server/turn-progress.js";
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
  readCodexAnswers,
  readCodexInbound,
  recordedProjectRoot,
} from "../helpers/tool-call-fixtures.js";
import { playTurn, type TurnStep } from "../helpers/turn-events.js";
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
  "recette-plan-todo.jsonl",
  "synthetic-mcp-tool-call.jsonl",
];
const PROMPT_TIMEOUT_MS = 20;

/** The person's answers, by what Codex was told of them. */
const DECISION_BY_ANSWER = new Map<string, PermissionDecisionValue>([
  [CODEX_APPROVAL_DECISIONS.ACCEPT, PERMISSION_DECISIONS.ALLOW_ONCE],
  ["acceptForSession", PERMISSION_DECISIONS.ALLOW_RULE],
  [CODEX_APPROVAL_DECISIONS.DECLINE, PERMISSION_DECISIONS.DENY],
]);

interface Replayed {
  steps: TurnStep[];
  prompts: PendingRequest[];
}

function eventsOf(steps: readonly TurnStep[]): RunnerEvent[] {
  return steps.filter((step) => step.type !== "decision");
}

async function replayCodex(name: string, root: string): Promise<Replayed> {
  const adapter = createCodexAdapter();
  const steps: TurnStep[] = [];
  const prompts: PendingRequest[] = [];
  const answers = readCodexAnswers(name, root);
  let answer: PermissionDecisionValue | undefined;
  const { bus } = createTestBus({
    timeoutMs: PROMPT_TIMEOUT_MS,
    policy: { hostProjectRoot: root },
    extra: {
      onPromptChat: (request) => {
        prompts.push(request);
        if (answer === undefined) return;
        bus.resolvePermission({
          requestId: request.requestId,
          decision: answer,
          rule: request.ruleOptions[0],
        });
      },
      onDecided: ({ callId, outcome, prompt }) => {
        if (callId === undefined) return;
        const { allowedBy } = outcome;
        const isPrompted = prompt !== undefined;
        steps.push({ type: "decision", callId, allowedBy, isPrompted });
      },
    },
  });
  const handler = createCodexPermissionHandler({
    conversationId: CONVERSATION_ID,
    permissionBus: bus,
    getSettings: () => TURN_SETTINGS,
    getChanges: (itemId) => adapter.getChanges(itemId),
    hostProjectRoot: root,
    moduleRoots: [],
    getPendingMcpCalls: () => adapter.pendingMcpCalls(),
    onToolDecision: ({ callId, allowedBy }) => {
      if (callId === undefined) return;
      steps.push({ type: "decision", callId, allowedBy, isPrompted: false });
    },
  });
  for (const frame of readCodexInbound(name, root)) {
    if (frame.id === undefined) {
      steps.push(...adapter.handle(frame));
    } else {
      answer = DECISION_BY_ANSWER.get(answers.get(frame.id) ?? "");
      await handler.handle({ ...frame, id: frame.id });
    }
  }
  return { steps, prompts };
}

function playRecordedTurn(steps: readonly TurnStep[]) {
  return playTurn(steps.filter((step) => step.type !== "done"));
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

function turnOf(played: ReturnType<typeof playRecordedTurn>) {
  return {
    stored: played.stored.map((message) => ({
      role: message.role,
      callId: message.callId,
      status: message.status,
      outcome: message.outcome,
      allowedBy: message.allowedBy,
    })),
    editedFiles: played.editedFiles,
    mutatingCallIds: [...played.turn.mutatingCallIds],
    builderOps: played.turn.builderOps,
  };
}

function providerParity(steps: TurnStep[], root: string) {
  const calls = callsOf(eventsOf(steps));
  const played = playRecordedTurn(steps);
  return {
    calls: calls.map(classify),
    turn: turnOf(played),
    audit: auditOf(played.stored, root),
  };
}

async function codexParity(name: string, root: string) {
  const replayed = await replayCodex(name, root);
  return {
    dump: name,
    ...providerParity(replayed.steps, root),
  };
}

async function parityReport(root: string) {
  return {
    claude: providerParity(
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

async function providerWire(steps: TurnStep[], root: string) {
  const events = eventsOf(steps);
  return {
    messages: snapshotMessages(playRecordedTurn(steps).stored),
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
        ...(await providerWire(replayed.steps, root)),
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
    .replaceAll(root.replaceAll("\\", "/"), "<root>")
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
