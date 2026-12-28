import { z } from "zod";
import {
  asksPerson,
  decideEscalation,
  type EditRoots,
  type EscalationKind,
} from "../../agent/approval-decisions.js";
import type { PermissionBus } from "../../agent/permission-bus.js";
import type {
  QuestionAnswers,
  QuestionRequest,
} from "../../agent/question-bus.js";
import { isLiveReadItem, isMutatingItem } from "../../agent/item-kinds.js";
import type { ToolCallHooks, ToolDecision } from "../../agent/provider.js";
import {
  CODEX_APPROVAL_DECISIONS,
  CODEX_COMMAND_APPROVAL_METHOD,
  CODEX_FILE_CHANGE_APPROVAL_METHOD,
  CODEX_LOG_PREFIX,
  CODEX_UNKNOWN_APPROVAL_METHOD,
} from "../../constants/codex.js";
import { resolveReadRoots } from "../../agent/read-access.js";
import { isAnalystToolName } from "../../constants/mcp.js";
import type { AssistantMode } from "../../state/assistant-mode.js";
import type { McpToolItem } from "../../agent/tool-items.js";
import type { JsonValue } from "../../protocol/json.js";
import type { ToolItem } from "../../protocol/tool-items.js";
import type { TurnSettings } from "../../state/settings-types.js";
import { toolItemOf } from "../tool-items.js";
import type { CodexFileChange, CodexMcpCall } from "./adapter.js";
import type { JsonRpcServerRequest } from "../json-rpc.js";
import { createPatchDirectories } from "./patch-directories.js";
import type { v2 } from "./protocol/index.js";
import { CODEX_TOOL_NAMES } from "./tool-items.js";
import {
  answerUserInput,
  CODEX_USER_INPUT_METHOD,
  userInputParamsSchema,
} from "./user-input.js";
import {
  CODEX_MCP_ELICITATION_METHOD,
  decideElicitation,
  type ElicitationVerdict,
  mcpElicitationParamsSchema,
} from "./mcp-elicitation.js";

const INTERRUPTED_ELICITATION_REASON =
  "declined an elicitation that arrived after the turn was interrupted";

type CodexApprovalDecisionResponse = {
  decision: string;
};

type CodexElicitationResponse = {
  action: "accept" | "decline";
  content: Record<string, never> | null;
  _meta: null;
};

type CodexServerRequestResponse =
  | CodexApprovalDecisionResponse
  | CodexElicitationResponse
  | v2.ToolRequestUserInputResponse;

export interface CodexPermissionDeps {
  conversationId: string;
  permissionBus?: PermissionBus;
  /** Shows the questions of a `request_user_input` request; without it they are declined. */
  requestQuestion?: (req: QuestionRequest) => Promise<QuestionAnswers>;
  /** Read live, so a safe/vibe flip takes effect without a new session. */
  getSettings: () => TurnSettings;
  getChanges: (itemId: string) => CodexFileChange[];
  hostProjectRoot: string;
  moduleRoots: readonly string[];
  getPendingMcpCalls: () => CodexMcpCall[];
  onToolDecision?: (decision: ToolDecision) => void;
  /** Awaited before an approved change runs (the turn's checkpoint). */
  beforeMutation?: () => Promise<void>;
  /** Awaited before a tool that reads the running app, after `beforeMutation`. */
  beforeLiveRead?: () => Promise<void>;
  isHeldCall?: ToolCallHooks["isHeldCall"];
  isMemberConfirmed?: (toolName: string) => boolean;
  /** Analyst refuses every request; absent, the session is Builder's. */
  profile?: AssistantMode;
}

export interface CodexPermissionHandler {
  handle(request: JsonRpcServerRequest): Promise<CodexServerRequestResponse>;
  /** Declines everything still pending, used when a turn is interrupted. */
  cancelPending(): void;
  /** Lifts that refusal for the next turn, which the user is entitled to. */
  resume(): void;
  consecutiveDenials(): number;
}

/** What the app-server asks approval for, as Codex names it. */
interface ApprovalSubject {
  kind: EscalationKind;
  toolName: string;
  args: JsonValue;
  item: ToolItem;
  callId?: string;
  changes: readonly CodexFileChange[];
}

function subjectOf(
  call: Pick<
    ApprovalSubject,
    "kind" | "toolName" | "args" | "callId" | "changes"
  >,
): ApprovalSubject {
  return { ...call, item: toolItemOf(call.toolName, call.args) };
}

/** One change of a patch as its approval carries it, the diff included. */
function approvedChange(change: CodexFileChange): JsonValue {
  const { path, kind, diff, movePath } = change;
  return movePath === undefined
    ? { path, kind, diff }
    : { path, kind, diff, move_path: movePath };
}

const commandApprovalParamsSchema = z.object({
  command: z.string().nullish(),
  cwd: z.string().nullish(),
  itemId: z.string().optional(),
});

const fileChangeApprovalParamsSchema = z.object({
  itemId: z.string().optional(),
});

type CommandApprovalParams = z.infer<typeof commandApprovalParamsSchema>;

type FileChangeApprovalParams = z.infer<typeof fileChangeApprovalParamsSchema>;

function accept(): CodexApprovalDecisionResponse {
  return { decision: CODEX_APPROVAL_DECISIONS.ACCEPT };
}

function decline(): CodexApprovalDecisionResponse {
  return { decision: CODEX_APPROVAL_DECISIONS.DECLINE };
}

const ACCEPTED_ELICITATION: CodexElicitationResponse = {
  action: "accept",
  content: {},
  _meta: null,
};

const DECLINED_ELICITATION: CodexElicitationResponse = {
  action: "decline",
  content: null,
  _meta: null,
};

function pendingMcpCall(
  deps: CodexPermissionDeps,
  callId: string | undefined,
): CodexMcpCall | undefined {
  return deps.getPendingMcpCalls().find((pending) => pending.id === callId);
}

async function beforeLiveReadOf(
  deps: CodexPermissionDeps,
  item: ToolItem,
): Promise<void> {
  if (isLiveReadItem(item)) await deps.beforeLiveRead?.();
}

async function askBeforeMcpCall(
  deps: CodexPermissionDeps,
  decision: ToolDecision,
  item: McpToolItem,
): Promise<CodexElicitationResponse> {
  if (deps.permissionBus === undefined) return DECLINED_ELICITATION;
  const call = pendingMcpCall(deps, decision.callId);
  const outcome = await deps.permissionBus.requestPermission({
    conversationId: deps.conversationId,
    toolName: decision.toolName,
    args: call?.arguments,
    item,
    callId: decision.callId,
  });
  if (!outcome.isAllowed) return DECLINED_ELICITATION;
  await deps.beforeMutation?.();
  await beforeLiveReadOf(deps, item);
  return ACCEPTED_ELICITATION;
}

async function answerElicitation(
  deps: CodexPermissionDeps,
  verdict: ElicitationVerdict,
): Promise<CodexElicitationResponse> {
  if (verdict.action === "decline") {
    if (verdict.decision !== undefined) deps.onToolDecision?.(verdict.decision);
    console.warn(`${CODEX_LOG_PREFIX} ${verdict.reason}`);
    return DECLINED_ELICITATION;
  }
  const { callId, decision, item } = verdict;
  if (asksPerson(callId, item, deps.getSettings(), deps.isHeldCall)) {
    return askBeforeMcpCall(deps, decision, item);
  }
  if (deps.isMemberConfirmed?.(decision.toolName) !== true) {
    deps.onToolDecision?.(decision);
  }
  if (isMutatingItem(item)) await deps.beforeMutation?.();
  await beforeLiveReadOf(deps, item);
  return ACCEPTED_ELICITATION;
}

function describeCommand(params: CommandApprovalParams): ApprovalSubject {
  const { command, cwd, itemId } = params;
  const text = command ?? "";
  return subjectOf({
    kind: "command",
    toolName: CODEX_TOOL_NAMES.COMMAND,
    args: cwd ? { command: text, cwd } : { command: text },
    callId: itemId,
    changes: [],
  });
}

function describeFileChange(
  deps: CodexPermissionDeps,
  params: FileChangeApprovalParams,
): ApprovalSubject {
  const { itemId } = params;
  const changes = itemId === undefined ? [] : deps.getChanges(itemId);
  return subjectOf({
    kind: "fileChange",
    toolName: CODEX_TOOL_NAMES.FILE_CHANGE,
    args: { changes: changes.map(approvedChange) },
    callId: itemId,
    changes,
  });
}

function subjectDescriber(
  deps: CodexPermissionDeps,
  request: JsonRpcServerRequest,
): (() => ApprovalSubject) | undefined {
  switch (request.method) {
    case CODEX_COMMAND_APPROVAL_METHOD:
      return () =>
        describeCommand(
          commandApprovalParamsSchema.safeParse(request.params).data ?? {},
        );
    case CODEX_FILE_CHANGE_APPROVAL_METHOD:
      return () =>
        describeFileChange(
          deps,
          fileChangeApprovalParamsSchema.safeParse(request.params).data ?? {},
        );
    default:
      return undefined;
  }
}

/**
 * The verdict on one elicitation: an Analyst session runs only its own tools,
 * a Builder session every tool the chat auto-allows. A call answers one consent.
 */
function judgeElicitation(
  deps: CodexPermissionDeps,
  request: JsonRpcServerRequest,
  isCancelled: boolean,
  answered: Set<string>,
): ElicitationVerdict {
  if (isCancelled) {
    return { action: "decline", reason: INTERRUPTED_ELICITATION_REASON };
  }
  const params = mcpElicitationParamsSchema.safeParse(request.params);
  const verdict = decideElicitation(
    params.data,
    deps.getPendingMcpCalls(),
    answered,
    deps.profile === "analyst" ? isAnalystToolName : undefined,
  );
  if (verdict.callId !== undefined) answered.add(verdict.callId);
  return verdict;
}

/**
 * Answers the app-server's approval requests. Any other server request that
 * expects a decision is refused rather than blindly accepted, and said out
 * loud: a decision method added by a later Codex release would otherwise turn
 * into a silent refusal loop with nothing pointing at it. The mode's answer
 * (ask, approve or decline: see `escalationAnswer`) is evaluated per request
 * rather than baked into the session, so a switch is immediate. A file change
 * is approved only when it stays under the project and its local modules
 * (`staysInRoots`) and touches nothing `asksInEveryMode` names; any other
 * asks. An approved file change runs the turn's checkpoint first, so the edit
 * can be undone, then creates the directories Codex cannot create itself under
 * its read-only profile. No decision is recorded for it: the audit reads an
 * edit that ran without one as a rule.
 */
export function createCodexPermissionHandler(
  deps: CodexPermissionDeps,
): CodexPermissionHandler {
  let denials = 0;
  let cancelled = false;
  const answeredMcpCalls = new Set<string>();
  const patchRoots: EditRoots = {
    hostProjectRoot: deps.hostProjectRoot,
    roots: resolveReadRoots(deps.hostProjectRoot, deps.moduleRoots),
  };

  function countDenial(isAllowed: boolean): void {
    denials = isAllowed ? 0 : denials + 1;
  }

  async function ask(
    subject: ApprovalSubject,
  ): Promise<CodexApprovalDecisionResponse> {
    if (deps.permissionBus === undefined) return decline();
    const outcome = await deps.permissionBus.requestPermission({
      conversationId: deps.conversationId,
      toolName: subject.toolName,
      args: subject.args,
      item: subject.item,
      callId: subject.callId,
    });
    countDenial(outcome.isAllowed);
    if (!outcome.isAllowed) return decline();
    await deps.beforeMutation?.();
    await createPatchDirectories(subject.changes, patchRoots);
    return accept();
  }

  async function approve(
    subject: ApprovalSubject,
  ): Promise<CodexApprovalDecisionResponse> {
    countDenial(true);
    await deps.beforeMutation?.();
    await createPatchDirectories(subject.changes, patchRoots);
    return accept();
  }

  function block(subject: ApprovalSubject): CodexApprovalDecisionResponse {
    deps.onToolDecision?.({
      callId: subject.callId,
      toolName: subject.toolName,
      allowedBy: "blocked",
    });
    countDenial(false);
    return decline();
  }

  return {
    async handle(request) {
      if (request.method === CODEX_MCP_ELICITATION_METHOD) {
        return answerElicitation(
          deps,
          judgeElicitation(deps, request, cancelled, answeredMcpCalls),
        );
      }
      if (request.method === CODEX_USER_INPUT_METHOD) {
        return answerUserInput(
          deps,
          userInputParamsSchema.safeParse(request.params).data,
          cancelled,
        );
      }
      const describe = subjectDescriber(deps, request);
      if (describe === undefined) {
        console.warn(
          `${CODEX_LOG_PREFIX} ${CODEX_UNKNOWN_APPROVAL_METHOD} ${request.method}`,
        );
        return decline();
      }
      if (cancelled) return decline();
      const subject = describe();
      if (deps.profile === "analyst") return block(subject);
      const decision = await decideEscalation(
        subject.kind,
        subject.item,
        deps.getSettings(),
        patchRoots,
      );
      if (decision === "block") return block(subject);
      return decision === "approve" ? approve(subject) : ask(subject);
    },
    cancelPending: () => {
      cancelled = true;
    },
    resume: () => {
      cancelled = false;
    },
    consecutiveDenials: () => denials,
  };
}
