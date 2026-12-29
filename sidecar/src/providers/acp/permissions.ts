import {
  asksPerson,
  decideEscalation,
  type EditRoots,
  type EscalationKind,
} from "../../agent/approval-decisions.js";
import {
  isLiveReadItem,
  isMutatingBuilderItem,
  isMutatingItem,
  isReadOnlyItem,
} from "../../agent/item-kinds.js";
import type { PermissionBus } from "../../agent/permission-bus.js";
import type { ToolCallHooks, ToolDecision } from "../../agent/provider.js";
import {
  reachesSecretFile,
  searchGlobReachesSecretFile,
} from "../../agent/project-secrets.js";
import { asTheCliReadsIt, resolveReadRoots } from "../../agent/read-access.js";
import type { McpToolItem } from "../../agent/tool-items.js";
import {
  ACP_LOG_PREFIX,
  ACP_REQUEST_PERMISSION_METHOD,
  ACP_UNKNOWN_REQUEST_MESSAGE,
} from "../../constants/acp.js";
import { isAutoAllowedMcpTool } from "../../constants/mcp.js";
import type { JsonValue } from "../../protocol/json.js";
import type { ToolItem } from "../../protocol/tool-items.js";
import type { TurnSettings } from "../../state/settings-types.js";
import type { JsonRpcServerRequest } from "../json-rpc.js";
import { toolItemOf } from "../tool-items.js";
import type { AnnouncedCall } from "./adapter.js";
import {
  optionOfKind,
  type PermissionRequest,
  permissionRequestSchema,
} from "./schemas.js";

export interface AcpPermissionDeps {
  conversationId: string;
  permissionBus?: PermissionBus;
  /** Read live, so a change of mode takes effect without a new session. */
  getSettings: () => TurnSettings;
  hostProjectRoot: string;
  moduleRoots: readonly string[];
  /**
   * The call a request is about, announced to the chat first when the agent had
   * not announced it: the person is asked about a call the chat shows.
   */
  nameCall: (request: PermissionRequest) => AnnouncedCall;
  onToolDecision?: (decision: ToolDecision) => void;
  /** Awaited before an approved change runs (the turn's checkpoint). */
  beforeMutation?: () => Promise<void>;
  /** Awaited before a tool that reads the running app, after `beforeMutation`. */
  beforeLiveRead?: () => Promise<void>;
  isHeldCall?: ToolCallHooks["isHeldCall"];
}

export interface AcpPermissionHandler {
  /** Answers one request of the agent, with the result `session/request_permission` takes. */
  handle(request: JsonRpcServerRequest): Promise<JsonValue>;
  /** Answers everything pending, and everything the agent asks until `resume`, as cancelled: the turn was interrupted. */
  cancelPending(): void;
  /** Lifts that, for the next turn, which the person is entitled to. */
  resume(): void;
}

/** What the sidecar decides for a request, before it picks the agent's option that says so. */
type Verdict = "allow" | "reject";

const CANCELLED_ANSWER: JsonValue = { outcome: { outcome: "cancelled" } };

function selected(optionId: string): JsonValue {
  return { outcome: { outcome: "selected", optionId } };
}

/**
 * The agent's option that says what was decided, for this call alone: allowing
 * once or rejecting once. A request with no such option is cancelled, which no
 * option can mean wrongly: an agent allowed for good would stop asking.
 */
function answerOf(request: PermissionRequest, verdict: Verdict): JsonValue {
  const optionId = optionOfKind(
    request,
    verdict === "allow" ? "allow_once" : "reject_once",
  );
  return optionId === undefined ? CANCELLED_ANSWER : selected(optionId);
}

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}

function deferred(): Deferred {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/**
 * Decides one call as the Codex path decides its approvals for the same call,
 * by the mode of the conversation. A read or a search that names a secret file
 * is refused, as Claude's hook refuses it, and a read that names no file asks.
 */
function createDecider(
  deps: AcpPermissionDeps,
): (call: AnnouncedCall) => Promise<Verdict> {
  const roots: EditRoots = {
    hostProjectRoot: deps.hostProjectRoot,
    roots: resolveReadRoots(deps.hostProjectRoot, deps.moduleRoots),
  };

  async function allow(item: ToolItem): Promise<Verdict> {
    if (isMutatingItem(item)) await deps.beforeMutation?.();
    if (isLiveReadItem(item)) await deps.beforeLiveRead?.();
    return "allow";
  }

  function block(call: AnnouncedCall): Verdict {
    deps.onToolDecision?.({
      callId: call.callId,
      toolName: call.toolName,
      allowedBy: "blocked",
    });
    return "reject";
  }

  async function ask(call: AnnouncedCall, item: ToolItem): Promise<Verdict> {
    if (deps.permissionBus === undefined) return "reject";
    const outcome = await deps.permissionBus.requestPermission({
      conversationId: deps.conversationId,
      toolName: call.toolName,
      args: call.args,
      item,
      callId: call.callId,
    });
    return outcome.isAllowed ? allow(item) : "reject";
  }

  async function decideMcp(
    call: AnnouncedCall,
    item: McpToolItem,
  ): Promise<Verdict> {
    if (
      !isAutoAllowedMcpTool(call.toolName) ||
      asksPerson(call.callId, item, deps.getSettings(), deps.isHeldCall)
    ) {
      return ask(call, item);
    }
    deps.onToolDecision?.({
      callId: call.callId,
      toolName: call.toolName,
      allowedBy: isMutatingBuilderItem(item) ? "builder_auto" : "read_auto",
    });
    return allow(item);
  }

  async function decideEscalated(
    kind: EscalationKind,
    call: AnnouncedCall,
    item: ToolItem,
  ): Promise<Verdict> {
    const decision = await decideEscalation(
      kind,
      item,
      deps.getSettings(),
      roots,
    );
    if (decision === "block") return block(call);
    return decision === "approve" ? allow(item) : ask(call, item);
  }

  async function readsSecretFile(call: AnnouncedCall): Promise<boolean> {
    const reached = await Promise.all(
      call.readTargets.map(
        async (target) =>
          searchGlobReachesSecretFile(target) ||
          (await reachesSecretFile(
            asTheCliReadsIt(target),
            deps.hostProjectRoot,
          )),
      ),
    );
    return reached.includes(true);
  }

  async function decide(call: AnnouncedCall): Promise<Verdict> {
    const item = toolItemOf(call.toolName, call.args);
    if (call.mustAsk) return ask(call, item);
    if (item.type === "mcp_tool") return decideMcp(call, item);
    if (await readsSecretFile(call)) return block(call);
    if (item.type === "file_read" && call.readTargets.length === 0) {
      return ask(call, item);
    }
    if (isReadOnlyItem(item)) {
      deps.onToolDecision?.({
        callId: call.callId,
        toolName: call.toolName,
        allowedBy: "read_auto",
      });
      return "allow";
    }
    if (item.type === "file_change") {
      return decideEscalated("fileChange", call, item);
    }
    if (item.type === "command") return decideEscalated("command", call, item);
    return ask(call, item);
  }

  return decide;
}

/**
 * Answers the agent's permission requests. The agent writes its files and runs
 * its commands itself, so this is the one place the sidecar can still say no.
 * A call the agent runs without asking cannot be stopped here, and the turn's
 * change set is what lets the person undo it.
 */
export function createAcpPermissionHandler(
  deps: AcpPermissionDeps,
): AcpPermissionHandler {
  let cancel = deferred();
  let isCancelled = false;
  const decide = createDecider(deps);

  async function answer(request: PermissionRequest): Promise<JsonValue> {
    const verdict = await Promise.race([
      decide(deps.nameCall(request)),
      cancel.promise.then(() => "cancelled" as const),
    ]);
    if (verdict === "cancelled" || isCancelled) return CANCELLED_ANSWER;
    return answerOf(request, verdict);
  }

  return {
    handle(request) {
      if (request.method !== ACP_REQUEST_PERMISSION_METHOD) {
        return Promise.reject(
          new Error(`${ACP_UNKNOWN_REQUEST_MESSAGE} ${request.method}`),
        );
      }
      const parsed = permissionRequestSchema.safeParse(request.params);
      if (!parsed.success) {
        console.warn(
          `${ACP_LOG_PREFIX} ${ACP_UNKNOWN_REQUEST_MESSAGE} a malformed permission request`,
        );
        return Promise.resolve(CANCELLED_ANSWER);
      }
      if (isCancelled) return Promise.resolve(CANCELLED_ANSWER);
      return answer(parsed.data);
    },
    cancelPending() {
      isCancelled = true;
      cancel.resolve();
      deps.permissionBus?.cancelConversation(deps.conversationId);
    },
    resume() {
      isCancelled = false;
      cancel = deferred();
    },
  };
}
