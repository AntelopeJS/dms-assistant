import type { AssistantMode } from "./assistant-mode.js";
import { ACP_AGENT_NAMES, isAcpAgentName } from "../constants/acp-agents.js";
import type {
  AllowedBy,
  ChangeFileStatus,
  ChangeSetState,
  PermissionKind,
  ToolOutcome,
  TypecheckOutcome,
} from "../constants/audit.js";
import type { PromptOriginKind } from "../constants/saved-prompts.js";
import type { ChatMode, GenerationMode } from "./settings-types.js";

/**
 * The kinds of entry in a stored transcript. Besides the conversation turns
 * (`user`, `assistant`, `tool_use`, `tool_result`, `error`):
 * - `permission` is the audit record of a permission decision for a
 *   non-auto-allowed (i.e. mutating/shell/network) tool. It is emitted from the
 *   permission bridge, independent of the tool_use/tool_result pair, so
 *   approve/deny rates can be derived.
 * - `notice` is something the sidecar did or saw on the user's behalf (an
 *   auto-fix turn, an expired request, a skipped question),
 *   shown in the transcript as a notice rather than a user message.
 * - `change_set` is the change set a turn produced, by id; the summary travels
 *   separately.
 * - `question_answer` holds the answers given to an ask_user question, kept for
 *   the transcript.
 * - `data_result` is a value the DMS addressed to the user alone (a strict
 *   workspace's computation): shown in the chat, never sent to the model.
 */
export const STORED_MESSAGE_ROLES = [
  "user",
  "assistant",
  "tool_use",
  "tool_result",
  "permission",
  "error",
  "notice",
  "change_set",
  "question_answer",
  "data_result",
] as const;

type StoredMessageRole = (typeof STORED_MESSAGE_ROLES)[number];

export const STORED_MESSAGE_STATUSES = ["success", "error"] as const;
type StoredMessageStatus = (typeof STORED_MESSAGE_STATUSES)[number];

/**
 * Normalized outcome of a permission decision: the sidecar's three
 * PERMISSION_DECISIONS values collapse to approved (allow_once /
 * allow_session) vs denied (deny / timeout).
 */
export const STORED_PERMISSION_DECISIONS = ["approved", "denied"] as const;
type StoredPermissionDecision = (typeof STORED_PERMISSION_DECISIONS)[number];

/**
 * Lightweight record of a file the user attached, kept for redisplay on
 * reload. Deliberately excludes the base64 payload so the transcript store
 * stays small: the file itself lives inline in the live turn or on disk.
 */
interface StoredAttachmentMeta {
  name: string;
  mimeType: string;
  size: number;
}

interface AutoFixNotice {
  kind: "autofix";
  attempt: number;
  maxAttempts: number;
  errors: string[];
  timestampMs: number;
}

interface PermissionExpiredNotice {
  kind: "permission_expired";
  toolName: string;
  summary: string;
  timestampMs: number;
}

interface QuestionSkippedNotice {
  kind: "question_skipped";
  header: string;
  timestampMs: number;
}

/** The configured model was refused; the turn ran on `usedModel` instead. */
interface ModelFallbackNotice {
  kind: "model_fallback";
  requestedModel: string;
  usedModel: string;
  timestampMs: number;
}

/** Claude Code would not run Auto review on `model`; the chat asks first. */
interface AutoUnavailableNotice {
  kind: "auto_unavailable";
  model: string;
  timestampMs: number;
}

export type Notice =
  | AutoFixNotice
  | PermissionExpiredNotice
  | QuestionSkippedNotice
  | ModelFallbackNotice
  | AutoUnavailableNotice;

export interface QuestionAnswerRecord {
  header: string;
  question: string;
  answer: string | null;
  skipped: boolean;
  isCustom: boolean;
}

export interface StoredMessage {
  role: StoredMessageRole;
  content: string;
  toolName?: string;
  callId?: string;
  status?: StoredMessageStatus;
  decision?: StoredPermissionDecision;
  attachments?: StoredAttachmentMeta[];
  isRetryable?: boolean;
  timestampMs: number;
  outcome?: ToolOutcome;
  allowedBy?: AllowedBy;
  changeSetId?: string;
  notice?: Notice;
  answers?: QuestionAnswerRecord[];
  /** Set on calls made during an auto-fix turn. */
  isAutoFix?: boolean;
  /**
   * Permission records only, like the fields below it: what the request was
   * and when it was answered.
   */
  requestId?: string;
  kind?: PermissionKind;
  alwaysAsk?: boolean;
  summary?: string;
  args?: unknown;
  requestedAtMs?: number;
  expiresAtMs?: number;
  feedback?: string;
  decidedBy?: string;
}

/** Providers with a driver of their own; every other one is an ACP agent. */
export const NATIVE_PROVIDER_NAMES = ["claude", "codex"] as const;
export type NativeProviderName = (typeof NATIVE_PROVIDER_NAMES)[number];

/**
 * Agent backends the sidecar can drive. Stored on a conversation so a replayed
 * transcript says which one produced it. The order is the one a dashboard
 * lists them in.
 */
export const PROVIDER_NAMES = [
  ...NATIVE_PROVIDER_NAMES,
  ...ACP_AGENT_NAMES,
] as const;
export type ProviderName = (typeof PROVIDER_NAMES)[number];

/**
 * How a provider is driven: `native` has a driver of its own, `acp` is an
 * agent the sidecar speaks to over the Agent Client Protocol. The second tier
 * has no MCP mode and no Plan mode: the agent writes files itself.
 */
export const PROVIDER_TIERS = ["native", "acp"] as const;
export type ProviderTier = (typeof PROVIDER_TIERS)[number];

export function providerTier(name: ProviderName): ProviderTier {
  return isAcpAgentName(name) ? "acp" : "native";
}

export const DEFAULT_PROVIDER_NAME: ProviderName = PROVIDER_NAMES[0];

/** A conversation's agent session as its provider names it: what a session opened by a later sidecar resumes. */
export interface SavedSession {
  provider: ProviderName;
  /**
   * The mode the session ran in, which only a turn in that mode resumes;
   * absent on a session saved before modes, which ran in Builder.
   */
  assistant?: AssistantMode;
  /** Claude: the CLI's session id. Codex: the app-server's thread id. An ACP agent: its session id. */
  id: string;
}

/**
 * Tokens a conversation has cost so far, summed over its turns. Codex reports
 * them per model call; the Claude SDK reports them on the turn result.
 * `inputTokens` counts every input token, cache reads and cache writes
 * included; `cacheReadTokens` is the part of it read back from the prompt
 * cache, so `totalTokens - cacheReadTokens` is what the turns added anew.
 */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
}

export const EMPTY_TOKEN_USAGE: TokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  cacheReadTokens: 0,
};

/** The usage of two runs together. */
export function sumTokenUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    totalTokens: a.totalTokens + b.totalTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
  };
}

/** One turn's token cost, with its time, so per-day totals are exact. */
interface UsageEntry extends TokenUsage {
  timestampMs: number;
}

/** The saved prompt a conversation was started to run, and whether its schedule ran it. */
export interface ConversationOrigin {
  kind: PromptOriginKind;
  promptId: string;
  promptName: string;
}

export interface StoredConversation {
  messages: StoredMessage[];
  createdAtMs: number;
  updatedAtMs: number;
  /**
   * Set when its first turn runs; until then readers fall back to
   * DEFAULT_PROVIDER_NAME.
   */
  provider?: ProviderName;
  /** Absent until a provider reports usage at least once. */
  tokenUsage?: TokenUsage;
  /** The model that answered last, as the provider reported it. */
  model?: string;
  usageLog?: UsageEntry[];
  /**
   * The conversation's own approval mode, set from the defaults when its first
   * turn runs. Absent before then: the default applies. `generationMode`, the
   * conversation's own scope, follows the same rule.
   */
  mode?: ChatMode;
  generationMode?: GenerationMode;
  /**
   * The `userId` of the person whose request first wrote the conversation, set
   * once and never replaced. Absent until the first request of a named actor,
   * and on a conversation written by a connection that named no actor; see
   * `isVisibleTo` for who may use it then.
   */
  ownerId?: string;
  /** Builder or Analyst, pinned like the approval mode. */
  assistant?: AssistantMode;
  /** Absent until a provider names the session it opened for the conversation. */
  savedSession?: SavedSession;
  /** The saved prompt of the first request that ran one, set once and never replaced. */
  origin?: ConversationOrigin;
}

export interface StoredState {
  conversations: Record<string, StoredConversation>;
  /** When each deleted conversation was deleted, so its id is never reused; absent when none is. */
  deleted?: Record<string, number>;
}

/** What the transcript store alone knows of a conversation. */
export interface StoredConversationSummary {
  id: string;
  title: string;
  createdAtMs: number;
  updatedAtMs: number;
  messageCount: number;
  provider?: ProviderName;
  totalTokens: number;
  cacheReadTokens: number;
  assistant?: AssistantMode;
  origin?: ConversationOrigin;
}

export interface ChangeSetFile {
  path: string;
  status: ChangeFileStatus;
  added: number;
  removed: number;
}

/** What the chat and the Changes page show of one change set. */
export interface ChangeSetSummary {
  id: string;
  number: number;
  conversationId: string;
  title: string;
  createdAtMs: number;
  agent: ProviderName;
  scope: GenerationMode;
  isAutoFix: boolean;
  overlapped: boolean;
  files: ChangeSetFile[];
  added: number;
  removed: number;
  typecheck: TypecheckOutcome;
  state: ChangeSetState;
  stateChangedAtMs?: number;
  stateChangedBy?: string;
  askedBy?: string;
  approvalsNeeded: number;
  builderOps: number;
}

/** A person a change set records: the id lets an erasure find them by who they are. */
export interface ChangeSetActor {
  userId: string;
  name: string;
}

/** One undo or redo of a change set, for the audit log. */
interface ChangeSetStateChange {
  state: ChangeSetState;
  atMs: number;
  by?: string;
  byId?: string;
}

/** A change set as stored: the summary plus the two checkpoint trees. */
export interface ChangeSetRecord extends ChangeSetSummary {
  beforeTree: string;
  afterTree: string;
  pagePath?: string;
  askedById?: string;
  stateChangedById?: string;
  stateLog?: ChangeSetStateChange[];
}
