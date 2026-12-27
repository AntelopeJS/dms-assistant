import type {
  HookCallback,
  HookCallbackMatcher,
  HookEvent,
  SyncHookJSONOutput,
} from "@anthropic-ai/claude-agent-sdk";
import {
  CLAUDE_AUTO_PERMISSION_MODE,
  HOOK_ASK_DECISION,
  PRE_TOOL_USE_HOOK_EVENT,
} from "../../constants/claude.js";
import { SDK_PERMISSION_BEHAVIOR } from "../../constants/permissions.js";
import { SAFE_MODE_DENIED_MESSAGE } from "../../constants/settings.js";
import { z } from "zod";
import {
  isLiveReadItem,
  isMutatingItem,
  isWebItem,
} from "../../agent/item-kinds.js";
import { sessionToolResultsRoot } from "../../agent/read-access.js";
import type { ToolCallHooks } from "../../agent/provider.js";
import { effectiveGenerationMode } from "../../builder/capability.js";
import { JsonValueSchema } from "../../protocol/json.js";
import type { ToolItem } from "../../protocol/tool-items.js";
import type { TurnSettings } from "../../state/settings-types.js";
import { toolItemOf } from "../tool-items.js";
import {
  type GuardedCall,
  type GuardScope,
  isHostDecided,
  runsInSafeScope,
} from "./tool-guard.js";

/** The hook callbacks a session hands the SDK, by event. */
export type SdkHooks = Partial<Record<HookEvent, HookCallbackMatcher[]>>;

const SAFE_MODE_DENIAL: SyncHookJSONOutput = {
  hookSpecificOutput: {
    hookEventName: PRE_TOOL_USE_HOOK_EVENT,
    permissionDecision: SDK_PERMISSION_BEHAVIOR.DENY,
    permissionDecisionReason: SAFE_MODE_DENIED_MESSAGE,
  },
};

const HOST_DECISION: SyncHookJSONOutput = {
  hookSpecificOutput: {
    hookEventName: PRE_TOOL_USE_HOOK_EVENT,
    permissionDecision: HOOK_ASK_DECISION,
  },
};

const NO_DECISION: SyncHookJSONOutput = { continue: true };

const preToolUseInputSchema = z.object({
  session_id: z.string().catch(""),
  transcript_path: z.string().catch(""),
  cwd: z.string().min(1).optional().catch(undefined),
  tool_name: z.string().catch(""),
  tool_use_id: z.string().catch(""),
  tool_input: z.record(z.string(), JsonValueSchema).catch({}),
  permission_mode: z.string().optional().catch(undefined),
});

type PreToolUseCall = z.infer<typeof preToolUseInputSchema>;

function isAutoReviewOrUnstated(call: PreToolUseCall): boolean {
  return (
    call.permission_mode === undefined ||
    call.permission_mode === CLAUDE_AUTO_PERMISSION_MODE
  );
}

export interface PreToolUseDeps
  extends
    Omit<GuardScope, "settings" | "shellFolder">,
    Pick<
      ToolCallHooks,
      "onToolDecision" | "beforeMutation" | "beforeLiveRead"
    > {
  getSettings: () => TurnSettings;
}

function isAskedInAskFirst(item: ToolItem): boolean {
  return isMutatingItem(item) || isWebItem(item);
}

function decideByMode(
  deps: PreToolUseDeps,
  call: PreToolUseCall,
  guarded: GuardedCall,
  item: ToolItem,
  scope: GuardScope,
): SyncHookJSONOutput {
  if (isHostDecided(guarded, scope, call.permission_mode)) return HOST_DECISION;
  if (isAutoReviewOrUnstated(call) && isAskedInAskFirst(item)) {
    deps.onToolDecision?.({
      callId: call.tool_use_id,
      toolName: call.tool_name,
      allowedBy: "auto_approved",
    });
  }
  return NO_DECISION;
}

/**
 * Adds the session's own `tool-results` folder to the read roots, the one
 * place outside the project Claude Code saves a result too large for the
 * conversation. The hook runs before the call it announces, so the folder is a
 * root by the time the agent reads a saved result.
 */
function allowSessionToolResults(
  readRoots: string[],
  call: PreToolUseCall,
): void {
  const root = sessionToolResultsRoot(call.session_id, call.transcript_path);
  if (root !== undefined && !readRoots.includes(root)) readRoots.push(root);
}

/**
 * Enforces MCP mode as a `PreToolUse` hook. The CLI runs hooks before it
 * applies the permission mode, and a hook denial is final, so the refusal holds
 * in `acceptEdits` and `auto`, where `canUseTool` is never asked about an
 * edit, and in `plan`. The generation mode is read on every call: a safe/vibe flip applies
 * to the next tool call without a new session. The same hook holds every
 * mutating tool until the turn's checkpoint is taken: it runs before the tool
 * whatever the permission mode, which `canUseTool` does not. It also sends to
 * `canUseTool` each call the CLI would otherwise settle without asking the
 * person (see isHostDecided). In plan that is every command and every tool it
 * does not know, which the CLI would otherwise run unasked when it judges it
 * read-only.
 */
export function buildSafeModeHooks(deps: PreToolUseDeps): SdkHooks {
  const preToolUse: HookCallback = async (input) => {
    const call = preToolUseInputSchema.parse(input);
    allowSessionToolResults(deps.readRoots, call);
    const scope: GuardScope = {
      readRoots: deps.readRoots,
      hostProjectRoot: deps.hostProjectRoot,
      plansDirectory: deps.plansDirectory,
      shellFolder: call.cwd ?? deps.hostProjectRoot,
      settings: deps.getSettings(),
    };
    const guarded = { toolName: call.tool_name, args: call.tool_input };
    const item = toolItemOf(call.tool_name, call.tool_input);
    if (
      effectiveGenerationMode(scope.settings.generationMode) === "safe" &&
      !runsInSafeScope(guarded, scope)
    ) {
      deps.onToolDecision?.({
        callId: call.tool_use_id,
        toolName: call.tool_name,
        allowedBy: "blocked",
      });
      return SAFE_MODE_DENIAL;
    }
    if (isMutatingItem(item)) await deps.beforeMutation?.();
    if (isLiveReadItem(item)) await deps.beforeLiveRead?.();
    return decideByMode(deps, call, guarded, item, scope);
  };
  return { [PRE_TOOL_USE_HOOK_EVENT]: [{ hooks: [preToolUse] }] };
}
