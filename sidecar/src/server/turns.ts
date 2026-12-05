import { pageOf } from "./host-page.js";
import { editedPaths } from "../agent/item-kinds.js";
import type { RunnerContext } from "../agent/runner.js";
import type { RunnerEvent } from "../agent/runner-events.js";
import { effectiveGenerationMode } from "../builder/capability.js";
import { MAX_AUTO_HEAL_ATTEMPTS } from "../constants/safety-net.js";
import { WS_LOG_PREFIX } from "../constants/ws.js";
import { type AnyServerEventType, EVENT_TYPES } from "../protocol/events.js";
import type { AttachmentType, FocusBlockType } from "../protocol/messages.js";
import {
  CLOSED_CONVERSATION_MESSAGES,
  truncateTitle,
} from "../state/conversations.js";
import {
  type ChangeSetRecord,
  sumTokenUsage,
  type TokenUsage,
} from "../state/types.js";
import { broadcastConversationList, emitNotice } from "./chat-events.js";
import { cancelCallRequests, cancelTurnRequests } from "./permission-events.js";
import { inspectBuild } from "./safety-net.js";
import type { EditTracker } from "../agent/edit-tracker.js";
import type { ChatSocketRegistry } from "./chat-socket-registry.js";
import type { LiveTurnStore } from "./live-turns.js";
import type { RequestCancelServices } from "./permission-events.js";
import type { SidecarServices } from "./services.js";
import type { ActiveTurn, TurnRegistry } from "./turn-registry.js";
import {
  endToolCall,
  startToolCall,
  stopOpenCalls,
  type ToolCallServices,
} from "./tool-calls.js";
import { startTurnProgress } from "./turn-progress.js";
import { admitTurn, isAnalystTurn, resumableSessionId } from "./turn-access.js";

const AUTO_FIX_TITLE_PREFIX = "Auto-fix: ";

/** One turn to run: what the agent is sent and what the user asked. */
export interface TurnRequest {
  conversationId: string;
  /** The text the agent is sent. */
  content: string;
  /** The user's request, for the change set title. */
  request: string;
  attachments?: AttachmentType[];
  isAutoFix: boolean;
  includePageContext?: boolean;
  focusBlock?: FocusBlockType;
}

/** Where a turn's wire events go: the live replay and the chat sockets. */
interface DispatchServices {
  liveTurns: Pick<LiveTurnStore, "append" | "end">;
  chatSocketRegistry: Pick<ChatSocketRegistry, "send">;
}

/** What handling one runner event reads and writes. */
export interface TurnEventServices
  extends DispatchServices, ToolCallServices, RequestCancelServices {
  turns: Pick<TurnRegistry, "get" | "recordError">;
  editTracker: Pick<EditTracker, "record">;
}

function dispatch(
  services: DispatchServices,
  conversationId: string,
  event: AnyServerEventType,
  isTerminal: boolean,
): void {
  if (isTerminal) {
    services.liveTurns.end(conversationId);
  } else {
    services.liveTurns.append(conversationId, event);
  }
  services.chatSocketRegistry.send(conversationId, event);
}

function dispatchAll(
  services: DispatchServices,
  conversationId: string,
  events: AnyServerEventType[],
): void {
  for (const event of events) dispatch(services, conversationId, event, false);
}

function recordEditIfAny(
  services: TurnEventServices,
  conversationId: string,
  ev: RunnerEvent,
): void {
  if (ev.type !== "tool_use") return;
  for (const path of editedPaths(ev.item)) {
    services.editTracker.record(conversationId, path);
  }
}

type TurnEventHandler<T extends RunnerEvent["type"]> = (
  services: TurnEventServices,
  conversationId: string,
  ev: Extract<RunnerEvent, { type: T }>,
) => AnyServerEventType | null;

function endTurnEvents(
  services: TurnEventServices,
  conversationId: string,
): void {
  cancelTurnRequests(services, conversationId);
  dispatchAll(
    services,
    conversationId,
    stopOpenCalls(services, conversationId),
  );
}

type TurnEventHandlers = {
  [K in RunnerEvent["type"]]: TurnEventHandler<K>;
};

const TURN_EVENT_HANDLERS: TurnEventHandlers = {
  assistant_text: (services, conversationId, ev) => {
    services.conversationStore.appendMessage(conversationId, {
      role: "assistant",
      content: ev.text,
      timestampMs: Date.now(),
    });
    return null;
  },
  assistant_text_delta: (_services, conversationId, ev) => ({
    type: EVENT_TYPES.ASSISTANT_MESSAGE_CHUNK,
    conversationId,
    text: ev.text,
  }),
  tool_use: (services, conversationId, ev) => {
    startToolCall(services, conversationId, ev);
    return {
      type: EVENT_TYPES.TOOL_CALL_START,
      conversationId,
      callId: ev.callId,
      toolName: ev.toolName,
      args: ev.args,
      item: ev.item,
    };
  },
  tool_result: (services, conversationId, ev) => {
    cancelCallRequests(services, conversationId, ev.callId);
    return endToolCall(services, conversationId, ev);
  },
  done: (services, conversationId) => {
    endTurnEvents(services, conversationId);
    return { type: EVENT_TYPES.RUN_DONE, conversationId };
  },
  error: (services, conversationId, ev) => {
    endTurnEvents(services, conversationId);
    services.turns.recordError(conversationId, ev.message);
    services.conversationStore.appendMessage(conversationId, {
      role: "error",
      content: ev.message,
      isRetryable: ev.isRetryable,
      timestampMs: Date.now(),
    });
    return {
      type: EVENT_TYPES.RUN_ERROR,
      conversationId,
      error: ev.message,
      isRetryable: ev.isRetryable,
    };
  },
  activity: () => null,
};

function handlerFor<K extends RunnerEvent["type"]>(
  type: K,
): TurnEventHandler<K> {
  return TURN_EVENT_HANDLERS[type];
}

export function handleTurnEvent(
  services: TurnEventServices,
  conversationId: string,
  ev: RunnerEvent,
): void {
  recordEditIfAny(services, conversationId, ev);
  const wireEvent = handlerFor(ev.type)(services, conversationId, ev);
  if (wireEvent === null) return;
  const isTerminal = ev.type === "done" || ev.type === "error";
  dispatch(services, conversationId, wireEvent, isTerminal);
}

function addTurnUsage(
  services: SidecarServices,
  conversationId: string,
  usage: TokenUsage,
): void {
  const turn = services.turns.get(conversationId);
  if (turn !== undefined) {
    turn.usage = sumTokenUsage(turn.usage, usage);
    return;
  }
  services.conversationStore.recordTurnUsage(conversationId, usage, Date.now());
}

function buildRunnerContext(
  services: SidecarServices,
  request: TurnRequest,
): RunnerContext {
  const { conversationId } = request;
  const { provider } = services.settingsStore.get();
  const saved = services.conversationStore.get(conversationId)?.savedSession;
  const { assistant } = services.conversationModes.state(conversationId);
  return {
    conversationId,
    hostProjectRoot: services.hostProjectRoot,
    getCurrentPage: () => pageOf(services, conversationId),
    attachments: request.attachments,
    includePageContext: request.includePageContext,
    focusBlock: request.focusBlock,
    permissionBus: services.permissionBus,
    requestQuestion: (req) => services.questionBus.requestQuestion(req),
    createMcpServer: () =>
      isAnalystTurn(services, conversationId)
        ? services.createAnalystMcpServer(conversationId)
        : services.createMcpServer(conversationId),
    onToolDecision: (decision) => {
      if (decision.callId === undefined || decision.callId === "") return;
      services.callAudit.record(conversationId, decision.callId, {
        allowedBy: decision.allowedBy,
        isPrompted: false,
      });
    },
    onToolAnnounced: (callId, call) =>
      services.callLedger.announce(conversationId, callId, call),
    beforeMutation: async () => {
      const turn = services.turns.get(conversationId);
      if (turn === undefined) return;
      await turn.checkpoint.ready();
      if (!turn.isEnding) await services.reloadHold.hold(conversationId);
    },
    beforeLiveRead: () => services.reloadHold.releaseAll(),
    isHeldCall: (call) => services.heldCalls.isHeld(conversationId, call),
    onTokenUsage: (usage) => addTurnUsage(services, conversationId, usage),
    onModelUsed: (model) =>
      services.conversationStore.markModel(conversationId, model),
    onModelFallback: ({ requested, used }) =>
      emitNotice(services, conversationId, {
        kind: "model_fallback",
        requestedModel: requested,
        usedModel: used,
        timestampMs: Date.now(),
      }),
    onAutoRefused: (model) =>
      fallBackToAskFirst(services, conversationId, model),
    savedSessionId: resumableSessionId(saved, provider, assistant),
    onSessionSaved: (id) =>
      services.conversationStore.saveSession(conversationId, {
        provider,
        assistant,
        id,
      }),
  };
}

function fallBackToAskFirst(
  services: SidecarServices,
  conversationId: string,
  model: string,
): void {
  services.conversationModes.update(conversationId, { mode: "normal" });
  emitNotice(services, conversationId, {
    kind: "auto_unavailable",
    model,
    timestampMs: Date.now(),
  });
}

/**
 * Opens a turn's live state. It records the selected provider on the
 * conversation up front, so what the conversation shows as having answered is
 * what was chosen.
 */
function beginTurn(services: SidecarServices, request: TurnRequest): void {
  const { conversationId } = request;
  admitTurn(services, conversationId);
  services.liveTurns.begin(conversationId);
  services.conversationStore.markProvider(
    conversationId,
    services.settingsStore.get().provider,
  );
  services.conversationModes.pinDefaults(conversationId);
  services.turns.begin({
    conversationId,
    request: request.request,
    isAutoFix: request.isAutoFix,
    askedBy: services.askers.get(conversationId),
    pagePath: pageOf(services, conversationId).path,
    checkpoint: services.checkpoints.beginTurn(conversationId),
  });
  broadcastConversationList(services);
}

function publishChangeSet(
  services: SidecarServices,
  record: ChangeSetRecord,
  callIds: readonly string[],
): void {
  const { conversationId } = record;
  services.conversationStore.patchMessages(
    conversationId,
    (m) =>
      (m.role === "tool_use" || m.role === "tool_result") &&
      m.callId !== undefined &&
      callIds.includes(m.callId),
    { changeSetId: record.id },
  );
  services.conversationStore.appendMessage(conversationId, {
    role: "change_set",
    content: "",
    changeSetId: record.id,
    timestampMs: record.createdAtMs,
  });
  sendChangeSet(services, record);
}

export function sendChangeSet(
  services: SidecarServices,
  record: ChangeSetRecord,
): void {
  const changeSet = services.checkpoints
    .forConversation(record.conversationId)
    .find((c) => c.id === record.id);
  if (changeSet === undefined) return;
  services.chatSocketRegistry.send(record.conversationId, {
    type: EVENT_TYPES.CHANGE_SET,
    conversationId: record.conversationId,
    changeSet,
  });
}

/**
 * The typecheck a turn's change set starts with. Builder operations typecheck
 * before they write anything, so a turn that changed the project through them
 * alone passed. Any other turn is `skipped` until the safety net typechecks
 * the roots it edited: the agent's own typecheck call may have checked another
 * root.
 */
export function turnTypecheck(turn: ActiveTurn): ChangeSetRecord["typecheck"] {
  const isBuilderOnly =
    turn.builderOps > 0 && turn.builderOps >= turn.mutatingCallIds.length;
  return isBuilderOnly ? "passed" : "skipped";
}

async function recordChangeSet(
  services: SidecarServices,
  conversationId: string,
): Promise<ChangeSetRecord | null> {
  const turn = services.turns.get(conversationId);
  if (turn === undefined) return null;
  const mode = services.conversationModes.state(conversationId);
  const record = await turn.checkpoint.finish({
    conversationId,
    title: truncateTitle(
      turn.isAutoFix ? `${AUTO_FIX_TITLE_PREFIX}${turn.request}` : turn.request,
    ),
    agent: services.settingsStore.get().provider,
    scope: effectiveGenerationMode(mode.generationMode),
    isAutoFix: turn.isAutoFix,
    askedBy: turn.askedBy,
    approvalsNeeded: turn.approvalsNeeded,
    builderOps: turn.builderOps,
    typecheck: turnTypecheck(turn),
    pagePath: turn.pagePath,
  });
  if (record !== null) publishChangeSet(services, record, turn.mutatingCallIds);
  return record;
}

function recordUsage(services: SidecarServices, conversationId: string): void {
  const usage = services.turns.get(conversationId)?.usage;
  if (usage !== undefined && usage.totalTokens > 0) {
    services.conversationStore.recordTurnUsage(
      conversationId,
      usage,
      Date.now(),
    );
  }
  const conversation = services.conversationStore.get(conversationId);
  services.chatSocketRegistry.send(conversationId, {
    type: EVENT_TYPES.USAGE,
    conversationId,
    totalTokens: conversation?.tokenUsage?.totalTokens ?? 0,
    cacheReadTokens: conversation?.tokenUsage?.cacheReadTokens ?? 0,
    model: conversation?.model,
  });
}

async function finishTurn(
  services: SidecarServices,
  conversationId: string,
): Promise<ChangeSetRecord | null> {
  const turn = services.turns.get(conversationId);
  if (turn !== undefined) turn.isEnding = true;
  await services.reloadHold.release(conversationId);
  endTurnEvents(services, conversationId);
  services.liveTurns.end(conversationId);
  try {
    return await recordChangeSet(services, conversationId);
  } finally {
    recordUsage(services, conversationId);
    services.turns.end(conversationId);
    broadcastConversationList(services);
  }
}

/** Throws when the conversation is closed: no turn starts or goes on under a deleted or set-aside id. */
function assertOpen(services: SidecarServices, conversationId: string): void {
  const closure = services.conversationStore.closure(conversationId);
  if (closure !== null) throw new Error(CLOSED_CONVERSATION_MESSAGES[closure]);
}

/**
 * Runs one model turn end to end: tracking, the provider stream, then the
 * change set and the usage it leaves. Resolves with the change set, if any.
 * Every turn, the user's and auto-fix's, starts here, so a closed conversation
 * starts none, and a turn fails at its next event once its conversation closes.
 */
async function streamTurn(
  services: SidecarServices,
  request: TurnRequest,
): Promise<ChangeSetRecord | null> {
  const { conversationId } = request;
  beginTurn(services, request);
  const progress = startTurnProgress({
    conversationId,
    send: (event) => services.chatSocketRegistry.send(conversationId, event),
  });
  try {
    assertOpen(services, conversationId);
    const stream = services.runner.start(
      request.content,
      buildRunnerContext(services, request),
    );
    for await (const ev of stream) {
      assertOpen(services, conversationId);
      progress.observe(ev);
      handleTurnEvent(services, conversationId, ev);
    }
  } finally {
    progress.stop();
  }
  return finishTurn(services, conversationId);
}

async function streamTurnOrFail(
  services: SidecarServices,
  request: TurnRequest,
): Promise<ChangeSetRecord | null | undefined> {
  try {
    return await streamTurn(services, request);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`${WS_LOG_PREFIX} turn setup failed: ${message}`);
    await finishTurn(services, request.conversationId).catch(() => null);
    handleTurnEvent(services, request.conversationId, {
      type: "error",
      message,
    });
    return undefined;
  }
}

function applyTypecheck(
  services: SidecarServices,
  changeSet: ChangeSetRecord | null,
  typecheck: ChangeSetRecord["typecheck"],
): void {
  if (changeSet === null || typecheck === "skipped") return;
  const updated = services.checkpoints.setTypecheck(changeSet.id, typecheck);
  if (updated !== null) sendChangeSet(services, updated);
}

interface HealingPass {
  request: string;
  sinceMs: number;
  attempt: number;
  changeSet: ChangeSetRecord | null;
}

async function runSafetyNet(
  services: SidecarServices,
  conversationId: string,
  pass: HealingPass,
): Promise<void> {
  if (pass.attempt >= MAX_AUTO_HEAL_ATTEMPTS) return;
  if (services.turns.isAutoFixStopped(conversationId)) return;
  const editedFiles = services.editTracker.getEditedFiles(conversationId);
  if (editedFiles.length === 0) return;
  const report = await inspectBuild({
    editedFiles,
    knownRoots: [services.hostProjectRoot, ...services.moduleRoots],
    logsClient: services.logsClient,
    sinceMs: pass.sinceMs,
  });
  applyTypecheck(services, pass.changeSet, report.typecheck);
  if (report.healPrompt === null) return;
  if (services.turns.isAutoFixStopped(conversationId)) return;
  services.editTracker.clear(conversationId);
  const nextSinceMs = Date.now();
  emitNotice(services, conversationId, {
    kind: "autofix",
    attempt: pass.attempt + 1,
    maxAttempts: MAX_AUTO_HEAL_ATTEMPTS,
    errors: report.errors,
    timestampMs: nextSinceMs,
  });
  const changeSet = await streamTurnOrFail(services, {
    conversationId,
    content: report.healPrompt,
    request: pass.request,
    isAutoFix: true,
  });
  if (changeSet === undefined) return;
  await runSafetyNet(services, conversationId, {
    request: pass.request,
    sinceMs: nextSinceMs,
    attempt: pass.attempt + 1,
    changeSet,
  });
}

/**
 * One turn end-to-end: fresh edit tracking, the model turn, then the auto-heal
 * safety net. A setup failure (before any stream event) emits a terminal
 * run_error so the client never strands in its optimistic running state. The
 * auto-heal pass is best-effort; a failure in it must never propagate, or it
 * would abort the queue drain and strand the remaining follow-ups.
 */
export async function runTurnWithHealing(
  services: SidecarServices,
  request: TurnRequest,
): Promise<void> {
  const { conversationId } = request;
  services.turns.resetAutoFix(conversationId);
  services.editTracker.clear(conversationId);
  const sinceMs = Date.now();
  const changeSet = await streamTurnOrFail(services, request);
  if (changeSet === undefined) return;
  try {
    await runSafetyNet(services, conversationId, {
      request: request.request,
      sinceMs,
      attempt: 0,
      changeSet,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`${WS_LOG_PREFIX} safety net failed: ${message}`);
  }
}
