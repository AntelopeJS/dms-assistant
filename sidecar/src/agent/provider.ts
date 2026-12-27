import type { AllowedBy } from "../constants/audit.js";
import type { AiMcpServer } from "../mcp/types.js";
import type {
  AttachmentType,
  MemberAiCredential,
} from "../protocol/messages.js";
import type { SkillSource } from "../skills/types.js";
import type { AssistantMode } from "../state/assistant-mode.js";
import type { CurrentPage } from "../state/host-state.js";
import type { AppSettings, TurnSettings } from "../state/settings-types.js";
import type { TokenUsage } from "../state/types.js";
import type { PermissionBus } from "./permission-bus.js";
import type { QuestionAnswers, QuestionRequest } from "./question-bus.js";
import type { RunnerError, RunnerEvent } from "./runner-events.js";
import type { McpToolItem } from "./tool-items.js";

/**
 * A user turn before any provider-specific rendering. `text` is already grounded
 * with the host-context block; attachments are raw and each provider decides how
 * to carry them (inline blocks, files on disk, …).
 */
export interface TurnInput {
  text: string;
  attachments: readonly AttachmentType[];
}

/** How a call was let through (or refused) without the permission bus. */
export interface ToolDecision {
  callId?: string;
  toolName: string;
  allowedBy: AllowedBy;
}

/** The hooks a provider reports its tool calls through. */
export interface ToolCallHooks {
  /**
   * A call decided without the permission bus: auto-allowed reads, safe-mode
   * refusals. The bus reports its own decisions.
   */
  onToolDecision?: (decision: ToolDecision) => void;
  /** An MCP call the provider is about to run, with its id (see CallLedger). */
  onToolAnnounced?: (callId: string, call: McpToolItem) => void;
  /** Awaited before a mutating tool runs: the turn's checkpoint is taken. */
  beforeMutation?: () => Promise<void>;
  /**
   * Awaited before a tool that reads the running app (see `isLiveReadItem`),
   * after `beforeMutation`: every write so far must have reloaded.
   */
  beforeLiveRead?: () => Promise<void>;
  /**
   * Whether an approval or a question of the conversation waits for the user:
   * the time they take does not count against the tool that asked.
   */
  isWaitingForUser?: () => boolean;
  /**
   * Whether the DMS MCP holds a call to this call's tool in the conversation
   * until someone confirms it, or may be about to: the DMS may run this one, so
   * the person is asked first. A call it answers false for counts as running.
   */
  isHeldCall?: (callId: string, call: McpToolItem) => boolean;
  /**
   * Whether the DMS asks the member to confirm a call to this tool while it
   * runs (a mirrored member tool the DMS does not list as read-only): the
   * member's answer decides it, so the provider records no decision of its own.
   */
  isMemberConfirmed?: (toolName: string) => boolean;
}

/** Everything a provider needs to open a session for one conversation. */
export interface ProviderSessionContext extends ToolCallHooks {
  conversationId: string;
  hostProjectRoot: string;
  /** Reads the host's displayed page live, for the session's initial prompt. */
  getCurrentPage: () => CurrentPage;
  /** Settings in force when the session is created. */
  settings: TurnSettings;
  /**
   * The signed-in member's own credential, set only when turns run on the
   * member's subscription. The session runs on it and on nothing of the
   * machine's: not an environment variable, a saved token or a CLI login.
   */
  memberCredential?: MemberAiCredential;
  permissionBus?: PermissionBus;
  /** Shows a provider's own questions on the chat's question card. */
  requestQuestion?: (req: QuestionRequest) => Promise<QuestionAnswers>;
  mcpServer?: AiMcpServer;
  /**
   * Tokens one model call cost, as a delta the connection layer accumulates.
   * Providers that do not report usage never call it.
   */
  onTokenUsage?: (usage: TokenUsage) => void;
  /** The model that answered, reported whenever it changes. */
  onModelUsed?: (model: string) => void;
  /**
   * The configured model was refused and the turn ran on `used`, the
   * provider's default, instead.
   */
  onModelFallback?: (fallback: { requested: string; used: string }) => void;
  /**
   * The conversation's settings asked for Auto review and the provider runs
   * the turn on `model` without it (model, plan or a setting). Reported on
   * every turn that does so, until the settings stop asking for it.
   */
  onAutoRefused?: (model: string) => void;
  /**
   * The id this provider saved for the conversation's agent session: the
   * session opens on it, so the agent keeps its memory of earlier turns. A
   * provider that cannot find it opens a fresh session instead.
   */
  savedSessionId?: string;
  /**
   * The provider's id of the session once it is known, and again whenever it
   * changes: what a later sidecar passes back as `savedSessionId`.
   */
  onSessionSaved?: (id: string) => void;
  /**
   * Called when the session tears itself down, so the runner can drop it, with
   * the teardown so the runner can still wait for it.
   */
  onDisposed: (disposal: Promise<void>) => void;
}

/**
 * One live conversation on a provider. Settings travel with every turn, so a
 * provider that cannot change them in place stays correct without `applySettings`.
 */
export interface ProviderSession {
  runTurn(input: TurnInput, settings: TurnSettings): AsyncIterable<RunnerEvent>;
  interrupt(): void;
  /**
   * Resolves once the backend has released everything and a turn still running
   * has ended, with `reason` when given. Never rejects.
   */
  dispose(reason?: RunnerError): Promise<void>;
  /**
   * Optional in-place settings update. Takes effect at the latest on the next
   * turn; providers that only read settings per turn may omit it.
   */
  applySettings?(settings: TurnSettings): void;
}

/** The single seam every agent backend implements. */
export interface AgentProvider {
  createSession(ctx: ProviderSessionContext): Promise<ProviderSession>;
}

export interface AgentProviderOptions {
  timeoutMs?: number;
  settings?: AppSettings;
  /**
   * On-disk roots of loaded modules (from interface-core), auto-allowed for
   * read-only tools alongside the host project.
   */
  moduleRoots?: string[];
  /**
   * Module-contributed skill sources (from `antelopeJs.skills`), loaded into the
   * agent and added to the readable roots.
   */
  skillDirs?: SkillSource[];
  /**
   * Which assistant the sessions serve; each provider maps it to its own
   * session setup. Absent, sessions open as Builder sessions.
   */
  profile?: AssistantMode;
}
