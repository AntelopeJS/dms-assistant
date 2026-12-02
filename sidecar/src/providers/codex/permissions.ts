import { z } from "zod";
import type { ToolCallSubject } from "../../agent/held-calls.js";
import type { PermissionBus } from "../../agent/permission-bus.js";
import {
  CODEX_CHANGE_DIFF_ARG,
  CODEX_CHANGE_KIND_ARG,
} from "../../agent/permission-preview.js";
import type { ToolDecision } from "../../agent/provider.js";
import {
  asksBeforeBlockRemoval,
  isLiveReadTool,
  isMutatingTool,
} from "../../agent/tool-kinds.js";
import {
  CODEX_APPROVAL_DECISIONS,
  CODEX_COMMAND_APPROVAL_METHOD,
  CODEX_FILE_CHANGE_APPROVAL_METHOD,
  CODEX_LOG_PREFIX,
  CODEX_UNKNOWN_APPROVAL_METHOD,
} from "../../constants/codex.js";
import {
  BASH_COMMAND_ARG,
  EDIT_FILE_PATH_ARG,
  TOOL_LEXICON,
} from "../../constants/tool-lexicon.js";
import { EDIT_PATHS_KEY } from "../../agent/edit-targets.js";
import { reachesSecretFile } from "../../agent/project-secrets.js";
import { resolveReadRoots } from "../../agent/read-access.js";
import { isAnalystToolName } from "../../constants/mcp.js";
import type { AssistantMode } from "../../state/assistant-mode.js";
import type { TurnSettings } from "../../state/settings-types.js";
import type { CodexFileChange, CodexMcpCall } from "./adapter.js";
import type { CodexServerRequest } from "./client.js";
import { declinesEscalations } from "./config.js";
import { createPatchDirectories } from "./patch-directories.js";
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
  | CodexElicitationResponse;

export interface CodexPermissionDeps {
  conversationId: string;
  permissionBus?: PermissionBus;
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
  isHeldCall?: (call: ToolCallSubject) => boolean;
  isMemberConfirmed?: (toolName: string) => boolean;
  /** Analyst refuses every request; absent, the session is Builder's. */
  profile?: AssistantMode;
}

export interface CodexPermissionHandler {
  handle(request: CodexServerRequest): Promise<CodexServerRequestResponse>;
  /** Declines everything still pending, used when a turn is interrupted. */
  cancelPending(): void;
  /** Lifts that refusal for the next turn, which the user is entitled to. */
  resume(): void;
  consecutiveDenials(): number;
}

/** Every path a patch writes: each change's file, and a rename's destination. */
function changedPaths(changes: readonly CodexFileChange[]): string[] {
  return changes.flatMap((change) =>
    change.movePath === undefined
      ? [change.path]
      : [change.path, change.movePath],
  );
}

/**
 * Whether a patch writes `.env` or a variant, a rename's destination
 * included: those stay closed to the agent, as Claude's hook keeps them.
 */
async function writesSecretFile(
  changes: readonly CodexFileChange[],
  projectRoot: string,
): Promise<boolean> {
  const reached = await Promise.all(
    changedPaths(changes).map((path) => reachesSecretFile(path, projectRoot)),
  );
  return reached.includes(true);
}

interface ApprovalSubject {
  toolName: string;
  args: Record<string, string | string[]>;
  callId?: string;
  changes: readonly CodexFileChange[];
}

const commandApprovalParamsSchema = z.object({
  command: z.string().nullish(),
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

function asksPerson(
  deps: CodexPermissionDeps,
  decision: ToolDecision,
): boolean {
  if (asksBeforeBlockRemoval(decision.toolName, deps.getSettings())) {
    return true;
  }
  const call = pendingMcpCall(deps, decision.callId);
  if (call === undefined) return false;
  const subject = { toolName: decision.toolName, args: call.arguments };
  return deps.isHeldCall?.(subject) === true;
}

async function beforeLiveReadOf(
  deps: CodexPermissionDeps,
  toolName: string,
): Promise<void> {
  if (isLiveReadTool(toolName)) await deps.beforeLiveRead?.();
}

async function askBeforeMcpCall(
  deps: CodexPermissionDeps,
  decision: ToolDecision,
): Promise<CodexElicitationResponse> {
  if (deps.permissionBus === undefined) return DECLINED_ELICITATION;
  const call = pendingMcpCall(deps, decision.callId);
  const outcome = await deps.permissionBus.requestPermission({
    conversationId: deps.conversationId,
    toolName: decision.toolName,
    args: call?.arguments,
    callId: decision.callId,
  });
  if (!outcome.isAllowed) return DECLINED_ELICITATION;
  await deps.beforeMutation?.();
  await beforeLiveReadOf(deps, decision.toolName);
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
  const { decision } = verdict;
  if (asksPerson(deps, decision)) return askBeforeMcpCall(deps, decision);
  if (deps.isMemberConfirmed?.(decision.toolName) !== true) {
    deps.onToolDecision?.(decision);
  }
  if (isMutatingTool(decision.toolName)) await deps.beforeMutation?.();
  await beforeLiveReadOf(deps, decision.toolName);
  return ACCEPTED_ELICITATION;
}

/**
 * The verdict on one elicitation: an Analyst session runs only its own tools,
 * a Builder session every tool the chat auto-allows.
 */
function judgeElicitation(
  deps: CodexPermissionDeps,
  request: CodexServerRequest,
  isCancelled: boolean,
): ElicitationVerdict {
  if (isCancelled) {
    return { action: "decline", reason: INTERRUPTED_ELICITATION_REASON };
  }
  const params = mcpElicitationParamsSchema.safeParse(request.params);
  return decideElicitation(
    params.data,
    deps.getPendingMcpCalls(),
    deps.profile === "analyst" ? isAnalystToolName : undefined,
  );
}

/**
 * Answers the app-server's approval requests. Any other server request that
 * expects a decision is refused rather than blindly accepted, and said out
 * loud: a decision method added by a later Codex release would otherwise turn
 * into a silent refusal loop with nothing pointing at it. Safe and plan modes
 * decline every escalation, evaluated per request rather than baked into the
 * session, so the switch is immediate.
 */
export function createCodexPermissionHandler(
  deps: CodexPermissionDeps,
): CodexPermissionHandler {
  let denials = 0;
  let cancelled = false;
  const patchRoots = {
    hostProjectRoot: deps.hostProjectRoot,
    roots: resolveReadRoots(deps.hostProjectRoot, deps.moduleRoots),
  };

  function describeCommand(params: CommandApprovalParams): ApprovalSubject {
    const { command, itemId } = params;
    return {
      toolName: TOOL_LEXICON.BASH,
      args: { [BASH_COMMAND_ARG]: command ?? "" },
      callId: itemId,
      changes: [],
    };
  }

  function describeFileChange(
    params: FileChangeApprovalParams,
  ): ApprovalSubject {
    const { itemId } = params;
    const changes = itemId === undefined ? [] : deps.getChanges(itemId);
    const [first] = changes;
    return {
      toolName: TOOL_LEXICON.EDIT,
      args: {
        [EDIT_FILE_PATH_ARG]: first?.path ?? "",
        [EDIT_PATHS_KEY]: changedPaths(changes),
        [CODEX_CHANGE_KIND_ARG]: first?.kind ?? "",
        [CODEX_CHANGE_DIFF_ARG]: first?.diff ?? "",
      },
      callId: itemId,
      changes,
    };
  }

  function subjectDescriber(
    request: CodexServerRequest,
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
            fileChangeApprovalParamsSchema.safeParse(request.params).data ?? {},
          );
      default:
        return undefined;
    }
  }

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
      callId: subject.callId,
    });
    countDenial(outcome.isAllowed);
    if (!outcome.isAllowed) return decline();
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
          judgeElicitation(deps, request, cancelled),
        );
      }
      const describe = subjectDescriber(request);
      if (describe === undefined) {
        console.warn(
          `${CODEX_LOG_PREFIX} ${CODEX_UNKNOWN_APPROVAL_METHOD} ${request.method}`,
        );
        return decline();
      }
      if (cancelled) return decline();
      const subject = describe();
      if (
        declinesEscalations(deps.getSettings(), deps.profile) ||
        (await writesSecretFile(subject.changes, deps.hostProjectRoot))
      ) {
        return block(subject);
      }
      return ask(subject);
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
