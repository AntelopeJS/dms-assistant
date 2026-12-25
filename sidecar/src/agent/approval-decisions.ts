import { effectiveGenerationMode } from "../builder/capability.js";
import type { ToolItem } from "../protocol/tool-items.js";
import type {
  AppSettings,
  ChatMode,
  TurnSettings,
} from "../state/settings-types.js";
import { asksBeforeBlockRemoval, editedPaths } from "./item-kinds.js";
import { isAlwaysAsk } from "./permission-preview.js";
import { reachesSecretFile } from "./project-secrets.js";
import type { ToolCallHooks } from "./provider.js";
import type { McpToolItem } from "./tool-items.js";
import { writesUnder } from "./write-target.js";

/** What an approval request an agent raised is answered with. */
export type EscalationAnswer = "ask" | "approve" | "decline";

export type EscalationKind = "fileChange" | "command";

/**
 * How each chat mode answers an escalation, as Claude Code's modes do. One table
 * serves every agent that asks the sidecar for approval, Codex and the ACP
 * agents alike:
 * - Ask first asks about every file change and every command.
 * - Accept edits and Auto approve a file change themselves, after the turn's
 *   checkpoint, and still ask about every command. No such agent has a safety
 *   check of its own to run in Auto, so Auto edits as Accept edits does.
 * - Plan changes nothing: it declines both. Codex's own plan mode is sent as
 *   the turn's collaboration mode, and these declines are the guard behind it.
 *   An ACP agent has no Plan mode: its turns never run in it.
 */
const ESCALATION_ANSWERS: Record<
  EscalationKind,
  Record<ChatMode, EscalationAnswer>
> = {
  fileChange: {
    normal: "ask",
    acceptEdits: "approve",
    auto: "approve",
    plan: "decline",
  },
  command: {
    normal: "ask",
    acceptEdits: "ask",
    auto: "ask",
    plan: "decline",
  },
};

/**
 * Whether a turn runs in MCP mode: requested, and the Builder is present.
 * MCP mode without the Builder has no write route at all, so it degrades to
 * vibe rather than declining everything, as on the Claude path.
 */
export function isSafeMode(
  settings: Pick<AppSettings, "generationMode">,
): boolean {
  return effectiveGenerationMode(settings.generationMode) === "safe";
}

/**
 * The answer to an escalation under the turn's settings. MCP mode declines
 * every one, whatever the chat mode says: the Builder MCP tools write through
 * the host over HTTP, so they are outside the sandbox and keep working.
 */
export function escalationAnswer(
  kind: EscalationKind,
  settings: TurnSettings,
): EscalationAnswer {
  if (isSafeMode(settings)) return "decline";
  return ESCALATION_ANSWERS[kind][settings.mode];
}

/**
 * Whether an edit writes `.env` or a variant, a rename's destination
 * included: those stay closed to the agent, as Claude's hook keeps them.
 */
async function writesSecretFile(
  item: ToolItem,
  projectRoot: string,
): Promise<boolean> {
  const reached = await Promise.all(
    editedPaths(item).map((path) => reachesSecretFile(path, projectRoot)),
  );
  return reached.includes(true);
}

/**
 * Whether the subject asks the person in every mode, as on Claude's Accept
 * edits: a file that makes git run code, a project config file, a
 * file of the assistant's own state, and a
 * dependency file while that ask is on.
 */
function asksInEveryMode(
  item: ToolItem,
  settings: Pick<
    TurnSettings,
    "alwaysAskDependencies" | "alwaysAskBlockRemoval"
  >,
  hostProjectRoot: string,
): boolean {
  const { alwaysAskDependencies, alwaysAskBlockRemoval } = settings;
  return isAlwaysAsk({
    item,
    hostProjectRoot,
    alwaysAskDependencies,
    alwaysAskBlockRemoval,
  });
}

/** The project and its local modules, where an edit is the agent's to make once approved. */
export interface EditRoots {
  hostProjectRoot: string;
  /** The project and module roots, resolved. */
  roots: readonly string[];
}

/**
 * Whether the edit names at least one file and every file it writes, a
 * rename's destination included, lands under the project or one of its local
 * modules once links are followed. An edit anywhere else, or one the handler
 * cannot see, is the person's to allow in every mode.
 */
function staysInRoots(
  item: ToolItem,
  { hostProjectRoot, roots }: EditRoots,
): boolean {
  const paths = editedPaths(item);
  return (
    paths.length > 0 &&
    paths.every((path) => writesUnder(path, hostProjectRoot, roots))
  );
}

/** What the sidecar does with an approval request: refuses it, grants it, or leaves it to the person. */
export type EscalationDecision = "block" | "approve" | "ask";

/**
 * Decides an approval request for a file change or a command. It is blocked
 * when the mode declines it or it writes a secret file, approved when the mode
 * approves it, it stays in the project and touches nothing `asksInEveryMode`
 * names, and left to the person otherwise.
 */
export async function decideEscalation(
  kind: EscalationKind,
  item: ToolItem,
  settings: TurnSettings,
  roots: EditRoots,
): Promise<EscalationDecision> {
  const answer = escalationAnswer(kind, settings);
  if (
    answer === "decline" ||
    (await writesSecretFile(item, roots.hostProjectRoot))
  ) {
    return "block";
  }
  const isApproved =
    answer === "approve" &&
    !asksInEveryMode(item, settings, roots.hostProjectRoot) &&
    staysInRoots(item, roots);
  return isApproved ? "approve" : "ask";
}

/**
 * Whether the call to an MCP tool is the person's to allow in every mode: it
 * removes a block while that ask is on, or the DMS holds it until someone
 * confirms it.
 */
export function asksPerson(
  callId: string,
  item: McpToolItem,
  settings: Pick<TurnSettings, "alwaysAskBlockRemoval">,
  isHeldCall: ToolCallHooks["isHeldCall"],
): boolean {
  return (
    asksBeforeBlockRemoval(item, settings) ||
    isHeldCall?.(callId, item) === true
  );
}
