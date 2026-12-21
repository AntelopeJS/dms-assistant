import { randomUUID } from "node:crypto";
import type { AllowedBy } from "../constants/audit.js";
import {
  PERMISSION_DECISIONS,
  PERMISSION_DENIED_MESSAGE,
  PERMISSION_DENY_ALL_MESSAGE,
  PERMISSION_EXPIRED_MESSAGE,
  PERMISSION_FEEDBACK_PREFIX,
  PERMISSION_LOG_PREFIX,
  PERMISSION_NOT_ANSWERABLE_REASON,
  PERMISSION_SETTLEMENTS,
  PERMISSION_TIMEOUT_REASON,
  PERMISSION_UNATTENDED_MESSAGE,
  PERMISSION_UNKNOWN_REQUEST_REASON,
} from "../constants/permissions.js";
import type { ActionPreviewType } from "../protocol/action-preview.js";
import type {
  ActiveRuleType,
  PermissionRequestEventType,
} from "../protocol/events.js";
import type {
  PermissionDecisionValue,
  PermissionRuleType,
} from "../protocol/messages.js";
import type { ToolItem } from "../protocol/tool-items.js";
import type { HeldCalls, HoldMatch } from "./held-calls.js";
import { describeRequest } from "./permission-preview.js";
import {
  createPermissionRuleStore,
  isSameRule,
  type PermissionRuleStore,
} from "./permission-rules.js";
import { buildToolSummary } from "./tool-summary.js";

export interface PermissionRequest {
  conversationId: string;
  /** The provider's name for the call, as the transcript keeps it. */
  toolName: string;
  /** The provider's arguments for the call, as the transcript keeps them. */
  args: unknown;
  /** What the call does, read from `toolName` and `args` by the provider. */
  item: ToolItem;
  /** The provider's id for the call, when it gives one. */
  callId?: string;
  /**
   * A dashboard action the DMS asks the user to confirm while its call runs:
   * the card shows its preview, always asks and offers no rule.
   */
  action?: Omit<ActionPreviewType, "type">;
  /** The only user whose answer settles the request; anyone who may see it, when left out. */
  answerableBy?: string;
}

/** What the agent is told, and what the audit records, for one request. */
export interface PermissionOutcome {
  isAllowed: boolean;
  allowedBy: AllowedBy;
  feedback?: string;
  /** deny_all: the turn is to be stopped as well. */
  shouldInterrupt?: boolean;
  /** What the user typed on a card that asks them to type a confirmation. */
  confirmText?: string;
  /** Refused because nobody was there to answer. */
  isUnattended?: boolean;
}

/** A request waiting for the user, exactly as the chat is shown it. */
export type PendingRequest = Omit<PermissionRequestEventType, "type">;

type PermissionSettlementKind =
  | PermissionDecisionValue
  | (typeof PERMISSION_SETTLEMENTS)[keyof typeof PERMISSION_SETTLEMENTS];

export interface PermissionPolicy {
  hostProjectRoot: string;
  timeoutMs: number;
  alwaysAskDependencies: boolean;
  alwaysAskBlockRemoval: boolean;
}

/** Every decision the bus makes, prompted or not. */
export interface PermissionDecisionRecord {
  conversationId: string;
  callId?: string;
  toolName: string;
  outcome: PermissionOutcome;
  /** Set when the user was asked: the request and how it ended. */
  prompt?: PermissionPrompt;
}

export interface PermissionPrompt {
  request: PendingRequest;
  settledAs: PermissionSettlementKind;
  decidedAtMs: number;
  decidedBy?: string;
}

/** The user's answer to one request. */
interface PermissionAnswer {
  requestId: string;
  decision: PermissionDecisionValue;
  rule?: PermissionRuleType;
  feedback?: string;
  actor?: string;
  /** The user id of who answered, checked against the request's `answerableBy`. */
  answeredBy?: string;
  /** What they typed on a card that asks for a confirmation text. */
  confirmText?: string;
  /**
   * Whether they may answer a request raised for no one in particular, which
   * only Builder raises; false for a user who may not run Builder.
   */
  mayAnswerAny?: boolean;
}

export interface BusOptions {
  getPolicy: () => PermissionPolicy;
  onPromptChat: (event: PendingRequest) => void;
  onDecided?: (record: PermissionDecisionRecord) => void;
  onRulesChanged?: (conversationId: string, rules: ActiveRuleType[]) => void;
  onDenyAll?: (conversationId: string) => void;
  /**
   * Whether nobody is there to answer the conversation's requests: each is
   * denied at once and recorded as `auto_denied`, settled as `unattended`
   * with no card shown.
   */
  isUnattended?: (conversationId: string) => boolean;
  /** Overrides the policy's timeout (tests). */
  timeoutMs?: number;
  rules?: PermissionRuleStore;
  heldCalls?: Pick<HeldCalls, "holdOf">;
}

export interface PermissionBus {
  requestPermission(req: PermissionRequest): Promise<PermissionOutcome>;
  resolvePermission(answer: PermissionAnswer): void;
  /** The conversation a pending request belongs to; undefined once it is answered or gone. */
  conversationOf(requestId: string): string | undefined;
  /** Whose answer alone settles a pending request; undefined when anyone who sees it may. */
  answerableBy(requestId: string): string | undefined;
  getPendingForConversation(conversationId: string): PendingRequest[];
  countPending(conversationId?: string): number;
  /** Denies everything pending for the conversation (turn interrupted). */
  cancelConversation(conversationId: string): void;
  /** Denies what one call is waiting on: the call already ended. */
  cancelCall(conversationId: string, callId: string): void;
  /** Cancels what is pending and drops the conversation's rules. */
  forgetConversation(conversationId: string): void;
  listRules(conversationId: string): ActiveRuleType[];
  revokeRule(conversationId: string, ruleId: string): boolean;
}

interface PendingState {
  request: PendingRequest;
  resolve: (outcome: PermissionOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface BusState extends BusOptions {
  pending: Map<string, PendingState>;
  rules: PermissionRuleStore;
}

const DENIED: PermissionOutcome = { isAllowed: false, allowedBy: "denied" };

const UNATTENDED_DENIAL: PermissionOutcome = {
  isAllowed: false,
  allowedBy: "auto_denied",
  isUnattended: true,
};

/** The reason the agent reads when a request is refused. */
export function denialMessage(outcome: PermissionOutcome): string {
  if (outcome.allowedBy === "expired") return PERMISSION_EXPIRED_MESSAGE;
  if (outcome.isUnattended === true) return PERMISSION_UNATTENDED_MESSAGE;
  if (outcome.shouldInterrupt === true) return PERMISSION_DENY_ALL_MESSAGE;
  const feedback = outcome.feedback?.trim();
  if (feedback) return `${PERMISSION_FEEDBACK_PREFIX}${feedback}`;
  return PERMISSION_DENIED_MESSAGE;
}

function settle(
  state: BusState,
  pending: PendingState,
  outcome: PermissionOutcome,
  answer: Omit<PermissionPrompt, "request" | "decidedAtMs">,
): void {
  clearTimeout(pending.timer);
  state.pending.delete(pending.request.requestId);
  const { request } = pending;
  state.onDecided?.({
    conversationId: request.conversationId,
    callId: request.callId,
    toolName: request.toolName,
    outcome,
    prompt: { request, decidedAtMs: Date.now(), ...answer },
  });
  pending.resolve(outcome);
}

function addRule(
  state: BusState,
  pending: PendingState,
  rule: PermissionRuleType | undefined,
): void {
  const offered = pending.request.ruleOptions;
  if (rule === undefined || !offered.some((o) => isSameRule(o, rule))) return;
  const { conversationId } = pending.request;
  state.rules.add(conversationId, rule);
  state.onRulesChanged?.(conversationId, state.rules.list(conversationId));
}

function pendingOf(state: BusState, conversationId: string): PendingState[] {
  return [...state.pending.values()].filter(
    (p) => p.request.conversationId === conversationId,
  );
}

function denyAll(
  state: BusState,
  pending: PendingState,
  answer: PermissionAnswer,
): void {
  const outcome: PermissionOutcome = { ...DENIED, shouldInterrupt: true };
  const { conversationId } = pending.request;
  for (const other of [pending, ...pendingOf(state, conversationId)]) {
    if (!state.pending.has(other.request.requestId)) continue;
    settle(state, other, outcome, {
      settledAs: PERMISSION_DECISIONS.DENY_ALL,
      decidedBy: answer.actor,
    });
  }
  state.onDenyAll?.(conversationId);
}

type AnswerHandler = (
  state: BusState,
  pending: PendingState,
  answer: PermissionAnswer,
) => void;

const ANSWER_HANDLERS: Record<PermissionDecisionValue, AnswerHandler> = {
  allow_once: (state, pending, answer) =>
    settle(
      state,
      pending,
      answer.confirmText === undefined
        ? { isAllowed: true, allowedBy: "approved" }
        : {
            isAllowed: true,
            allowedBy: "approved",
            confirmText: answer.confirmText,
          },
      { settledAs: answer.decision, decidedBy: answer.actor },
    ),
  allow_rule: (state, pending, answer) => {
    addRule(state, pending, answer.rule);
    settle(
      state,
      pending,
      { isAllowed: true, allowedBy: "approved" },
      { settledAs: answer.decision, decidedBy: answer.actor },
    );
  },
  deny: (state, pending, answer) =>
    settle(
      state,
      pending,
      { ...DENIED, feedback: answer.feedback },
      { settledAs: answer.decision, decidedBy: answer.actor },
    ),
  deny_all: denyAll,
};

function scheduleTimeout(
  state: BusState,
  requestId: string,
  timeoutMs: number,
): ReturnType<typeof setTimeout> {
  return setTimeout(() => {
    const pending = state.pending.get(requestId);
    if (pending === undefined) return;
    console.warn(
      `${PERMISSION_LOG_PREFIX} ${PERMISSION_TIMEOUT_REASON} (requestId=${requestId})`,
    );
    settle(
      state,
      pending,
      { isAllowed: false, allowedBy: "expired" },
      { settledAs: PERMISSION_SETTLEMENTS.EXPIRED },
    );
  }, timeoutMs);
}

function heldCallOf(
  state: BusState,
  req: PermissionRequest,
): HoldMatch | undefined {
  if (req.item.type !== "mcp_tool") return undefined;
  return state.heldCalls?.holdOf(req.conversationId, req.item);
}

const TRANSLATION_KEY_MARK = "$";

function plainOr(label: string | undefined, fallback: string): string {
  return label === undefined || label.startsWith(TRANSLATION_KEY_MARK)
    ? fallback
    : label;
}

/**
 * The words an expired card and Ask again show: the action and its page, then
 * its table, by labels that are no translation key. The table's internal id
 * never shows.
 */
function actionSummary(action: Omit<ActionPreviewType, "type">): string {
  const what = plainOr(action.action.label, action.action.kind);
  const where = `${what} on ${plainOr(action.page.title, action.page.path)}`;
  const table = plainOr(action.table.title, "");
  return table === "" ? where : `${where} · ${table}`;
}

function actionExpiresAtMs(
  action: Omit<ActionPreviewType, "type">,
  deadlineMs: number,
): number {
  const proposalEndMs = Date.parse(action.expiresAt);
  return Number.isFinite(proposalEndMs)
    ? Math.min(deadlineMs, proposalEndMs)
    : deadlineMs;
}

async function buildPending(
  state: BusState,
  req: PermissionRequest,
  policy: PermissionPolicy,
  timeoutMs: number,
): Promise<PendingRequest> {
  const createdAtMs = Date.now();
  if (req.action !== undefined) {
    const pending: PendingRequest = {
      conversationId: req.conversationId,
      requestId: randomUUID(),
      callId: req.callId,
      toolName: req.toolName,
      args: req.args,
      item: req.item,
      summary: actionSummary(req.action),
      kind: "other",
      alwaysAsk: true,
      preview: { type: "action", ...req.action },
      ruleOptions: [],
      createdAtMs,
      expiresAtMs: actionExpiresAtMs(req.action, createdAtMs + timeoutMs),
    };
    if (req.answerableBy !== undefined) {
      pending.answerableBy = req.answerableBy;
    }
    return pending;
  }
  const description = await describeRequest({
    item: req.item,
    args: req.args,
    hostProjectRoot: policy.hostProjectRoot,
    alwaysAskDependencies: policy.alwaysAskDependencies,
    alwaysAskBlockRemoval: policy.alwaysAskBlockRemoval,
    held: heldCallOf(state, req),
  });
  return {
    conversationId: req.conversationId,
    requestId: randomUUID(),
    callId: req.callId,
    toolName: req.toolName,
    args: req.args,
    item: req.item,
    summary: buildToolSummary(req.toolName, req.item),
    ...description,
    createdAtMs,
    expiresAtMs: createdAtMs + timeoutMs,
  };
}

function decideWithoutAsking(
  state: BusState,
  req: PermissionRequest,
  request: PendingRequest,
  policy: PermissionPolicy,
): PermissionOutcome | null {
  if (request.alwaysAsk) return null;
  const subject = { item: req.item, hostProjectRoot: policy.hostProjectRoot };
  if (state.rules.matches(req.conversationId, subject)) {
    return { isAllowed: true, allowedBy: "rule" };
  }
  return null;
}

async function startRequest(
  state: BusState,
  req: PermissionRequest,
): Promise<PermissionOutcome> {
  const policy = state.getPolicy();
  const timeoutMs = state.timeoutMs ?? policy.timeoutMs;
  const request = await buildPending(state, req, policy, timeoutMs);
  if (state.isUnattended?.(req.conversationId) === true) {
    state.onDecided?.({
      ...req,
      outcome: UNATTENDED_DENIAL,
      prompt: {
        request,
        settledAs: PERMISSION_SETTLEMENTS.UNATTENDED,
        decidedAtMs: Date.now(),
      },
    });
    return UNATTENDED_DENIAL;
  }
  const automatic = decideWithoutAsking(state, req, request, policy);
  if (automatic !== null) {
    state.onDecided?.({ ...req, outcome: automatic });
    return automatic;
  }
  return new Promise<PermissionOutcome>((resolve) => {
    const timer = scheduleTimeout(
      state,
      request.requestId,
      Math.max(0, request.expiresAtMs - Date.now()),
    );
    state.pending.set(request.requestId, { request, resolve, timer });
    state.onPromptChat(request);
  });
}

function handleAnswer(state: BusState, answer: PermissionAnswer): void {
  const pending = state.pending.get(answer.requestId);
  if (pending === undefined) {
    console.warn(
      `${PERMISSION_LOG_PREFIX} ${PERMISSION_UNKNOWN_REQUEST_REASON} (requestId=${answer.requestId})`,
    );
    return;
  }
  const { answerableBy } = pending.request;
  const isTheirs =
    answerableBy === undefined
      ? answer.mayAnswerAny !== false
      : answer.answeredBy === answerableBy;
  if (!isTheirs) {
    console.warn(
      `${PERMISSION_LOG_PREFIX} ${PERMISSION_NOT_ANSWERABLE_REASON} (requestId=${answer.requestId})`,
    );
    return;
  }
  ANSWER_HANDLERS[answer.decision](state, pending, answer);
}

function cancelPending(state: BusState, pending: PendingState[]): void {
  for (const one of pending) {
    settle(state, one, DENIED, { settledAs: PERMISSION_SETTLEMENTS.CANCELLED });
  }
}

function cancelConversation(state: BusState, conversationId: string): void {
  cancelPending(state, pendingOf(state, conversationId));
}

function cancelCall(
  state: BusState,
  conversationId: string,
  callId: string,
): void {
  const ofCall = pendingOf(state, conversationId).filter(
    (p) => p.request.callId === callId,
  );
  cancelPending(state, ofCall);
}

export function createPermissionBus(opts: BusOptions): PermissionBus {
  const state: BusState = {
    ...opts,
    pending: new Map(),
    rules: opts.rules ?? createPermissionRuleStore(),
  };
  return {
    requestPermission: (req) => startRequest(state, req),
    resolvePermission: (answer) => handleAnswer(state, answer),
    conversationOf: (requestId) =>
      state.pending.get(requestId)?.request.conversationId,
    answerableBy: (requestId) =>
      state.pending.get(requestId)?.request.answerableBy,
    getPendingForConversation: (conversationId) =>
      pendingOf(state, conversationId).map((p) => p.request),
    countPending: (conversationId) =>
      conversationId === undefined
        ? state.pending.size
        : pendingOf(state, conversationId).length,
    cancelConversation: (conversationId) =>
      cancelConversation(state, conversationId),
    cancelCall: (conversationId, callId) =>
      cancelCall(state, conversationId, callId),
    forgetConversation(conversationId) {
      cancelConversation(state, conversationId);
      state.rules.forget(conversationId);
    },
    listRules: (conversationId) => state.rules.list(conversationId),
    revokeRule(conversationId, ruleId) {
      const isRevoked = state.rules.revoke(conversationId, ruleId);
      if (isRevoked) {
        state.onRulesChanged?.(
          conversationId,
          state.rules.list(conversationId),
        );
      }
      return isRevoked;
    },
  };
}
