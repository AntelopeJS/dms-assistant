import { z } from "zod";
import { ACTIVITY_KINDS } from "../constants/agent.js";
import { TURN_ERROR_CODES } from "../constants/analyst.js";
import {
  ALLOWED_BY_VALUES,
  CHANGE_FILE_STATUSES,
  CHANGE_SET_STATES,
  PERMISSION_KINDS,
  RULE_KINDS,
  TOOL_OUTCOMES,
  TYPECHECK_OUTCOMES,
} from "../constants/audit.js";
import { DEFAULT_SETTINGS } from "../constants/settings.js";
import {
  ACP_CHAT_MODES,
  CHAT_MODES,
  CHECKPOINT_RETENTION_DAYS,
  GENERATION_MODES,
  REQUEST_TIMEOUT_MINUTES,
  THINKING_LEVELS,
} from "../state/settings-types.js";
import { ASSISTANT_MODES } from "../state/assistant-mode.js";
import { PROVIDER_NAMES } from "../state/types.js";
import { ActionPreviewSchema } from "./action-preview.js";
import { JsonValueSchema } from "./json.js";
import { NoticeSchema } from "./notices.js";
import { ProviderStatusMapSchema } from "./provider-status.js";
import { ReloadHoldEvent } from "./reload-hold.js";
import { ToolItemSchema } from "./tool-items.js";
import {
  PERMISSION_DECISION_VALUES,
  PermissionRuleSchema,
  QueuedItemSchema,
} from "./messages.js";

export const EVENT_TYPES = {
  ASSISTANT_MESSAGE_CHUNK: "assistant_message_chunk",
  TOOL_CALL_START: "tool_call_start",
  TOOL_CALL_END: "tool_call_end",
  RUN_DONE: "run_done",
  RUN_ERROR: "run_error",
  RUN_RESUMED: "run_resumed",
  CONVERSATION_CLOSED: "conversation_closed",
  CONVERSATION_SNAPSHOT: "conversation_snapshot",
  CONVERSATION_LIST: "conversation_list",
  SETTINGS_UPDATE: "settings_update",
  PERMISSION_REQUEST: "permission_request",
  ASK_QUESTION: "ask_question",
  HOST_COMMAND_NAVIGATE: "host_command_navigate",
  QUEUE_STATE: "queue_state",
  USER_MESSAGE_ECHO: "user_message_echo",
  RUN_PROGRESS: "run_progress",
  PERMISSION_EXPIRED: "permission_expired",
  PERMISSION_RESOLVED: "permission_resolved",
  RULES_STATE: "rules_state",
  QUESTION_EXPIRED: "question_expired",
  CONVERSATION_MODE: "conversation_mode",
  NOTICE: "notice",
  CHANGE_SET: "change_set",
  USAGE: "usage",
  ANALYST_ACTIONS: "analyst_actions",
  DASHBOARD_DATA_CHANGED: "dashboard_data_changed",
  DATA_RESULT: "data_result",
} as const;

export const STATUS = {
  SUCCESS: "success",
  ERROR: "error",
} as const;

const STATUS_VALUES = [STATUS.SUCCESS, STATUS.ERROR] as const;

const AssistantMessageChunkEvent = z.object({
  type: z.literal(EVENT_TYPES.ASSISTANT_MESSAGE_CHUNK),
  conversationId: z.string(),
  text: z.string(),
});

const ToolCallStartEvent = z.object({
  type: z.literal(EVENT_TYPES.TOOL_CALL_START),
  conversationId: z.string(),
  callId: z.string(),
  toolName: z.string(),
  args: z.unknown(),
  item: ToolItemSchema,
});

const ToolOutcomeSchema = z.enum(TOOL_OUTCOMES);
const AllowedBySchema = z.enum(ALLOWED_BY_VALUES);

const ToolCallEndEvent = z.object({
  type: z.literal(EVENT_TYPES.TOOL_CALL_END),
  conversationId: z.string(),
  callId: z.string(),
  status: z.enum(STATUS_VALUES),
  result: z.unknown(),
  outcome: ToolOutcomeSchema,
  allowedBy: AllowedBySchema.optional(),
  changeSetId: z.string().optional(),
});

const RunDoneEvent = z.object({
  type: z.literal(EVENT_TYPES.RUN_DONE),
  conversationId: z.string(),
});

const RunErrorEvent = z.object({
  type: z.literal(EVENT_TYPES.RUN_ERROR),
  conversationId: z.string(),
  error: z.string(),
  isRetryable: z.boolean().optional(),
  /** Set when the request was refused rather than failed, see `TURN_ERROR_CODES`. */
  code: z.enum(TURN_ERROR_CODES).optional(),
  /** Set when an undo or redo of this change set was refused: no turn stopped. */
  changeSetId: z.string().optional(),
});

/**
 * Server -> chat: the conversation the chat opened is closed (deleted, or set
 * aside as unreadable) and takes no request; the chat starts a new one.
 */
const ConversationClosedEvent = z.object({
  type: z.literal(EVENT_TYPES.CONVERSATION_CLOSED),
  conversationId: z.string(),
  message: z.string(),
});

const RunResumedEvent = z.object({
  type: z.literal(EVENT_TYPES.RUN_RESUMED),
  conversationId: z.string(),
});

/**
 * Server -> chat: what a running turn is doing, sent when its activity
 * changes and as a heartbeat. `elapsedMs` counts from the turn start and
 * `idleMs` from the agent's last activity, so the chat can tell a working
 * turn from a quiet one, and a live connection from a dead one.
 */
const RunProgressEvent = z.object({
  type: z.literal(EVENT_TYPES.RUN_PROGRESS),
  conversationId: z.string(),
  activity: z.enum(ACTIVITY_KINDS),
  /** The retry attempt's own text; absent for every other activity. */
  detail: z.string().optional(),
  /** The tool being composed or run, for the `writing` and `tool` activities. */
  item: ToolItemSchema.optional(),
  elapsedMs: z.number(),
  idleMs: z.number(),
});

const SnapshotAttachmentMeta = z.object({
  name: z.string(),
  mimeType: z.string(),
  size: z.number(),
});

const QuestionAnswerRecordSchema = z.object({
  header: z.string(),
  question: z.string(),
  answer: z.string().nullable(),
  skipped: z.boolean(),
  isCustom: z.boolean(),
});

/**
 * Roles: user | assistant | tool_use | tool_result | error | notice |
 * change_set | question_answer | data_result. A `change_set` entry carries
 * only its id; the summary is in the snapshot's changeSets list. A
 * `data_result` entry's content is the value the DMS addressed to the user
 * alone, which the model never received.
 */
const ConversationSnapshotMessage = z.object({
  role: z.string(),
  content: z.string(),
  toolName: z.string().optional(),
  /** What a `tool_use` message's call does. */
  item: ToolItemSchema.optional(),
  callId: z.string().optional(),
  status: z.string().optional(),
  attachments: z.array(SnapshotAttachmentMeta).optional(),
  isRetryable: z.boolean().optional(),
  timestampMs: z.number(),
  outcome: ToolOutcomeSchema.optional(),
  allowedBy: AllowedBySchema.optional(),
  changeSetId: z.string().optional(),
  notice: NoticeSchema.optional(),
  answers: z.array(QuestionAnswerRecordSchema).optional(),
  isAutoFix: z.boolean().optional(),
});

const ChangeSetFileSchema = z.object({
  path: z.string(),
  status: z.enum(CHANGE_FILE_STATUSES),
  added: z.number(),
  removed: z.number(),
});

const ChangeSetSummarySchema = z.object({
  id: z.string(),
  number: z.number(),
  conversationId: z.string(),
  title: z.string(),
  createdAtMs: z.number(),
  agent: z.enum(PROVIDER_NAMES),
  scope: z.enum(GENERATION_MODES),
  isAutoFix: z.boolean(),
  overlapped: z.boolean(),
  files: z.array(ChangeSetFileSchema),
  added: z.number(),
  removed: z.number(),
  typecheck: z.enum(TYPECHECK_OUTCOMES),
  state: z.enum(CHANGE_SET_STATES),
  stateChangedAtMs: z.number().optional(),
  stateChangedBy: z.string().optional(),
  askedBy: z.string().optional(),
  approvalsNeeded: z.number(),
  builderOps: z.number(),
});

/**
 * A conversation's modes; `generationMode` is the effective one: vibe when the
 * Builder is absent.
 */
const ConversationModeSchema = z.object({
  conversationId: z.string(),
  mode: z.enum(CHAT_MODES),
  generationMode: z.enum(GENERATION_MODES),
  assistant: z.enum(ASSISTANT_MODES),
});

const ConversationModeEvent = ConversationModeSchema.extend({
  type: z.literal(EVENT_TYPES.CONVERSATION_MODE),
});

const ConversationSnapshotEvent = z.object({
  type: z.literal(EVENT_TYPES.CONVERSATION_SNAPSHOT),
  conversationId: z.string(),
  messages: z.array(ConversationSnapshotMessage),
  /** Names the whole transcript. */
  digest: z.string(),
  /** How many held messages `messages` follow. */
  after: z.number().int().nonnegative().optional(),
  changeSets: z.array(ChangeSetSummarySchema),
  mode: ConversationModeSchema,
  totalTokens: z.number(),
  cacheReadTokens: z.number(),
  model: z.string().optional(),
});

const ConversationSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  createdAtMs: z.number(),
  updatedAtMs: z.number(),
  messageCount: z.number(),
  provider: z.enum(PROVIDER_NAMES).optional(),
  totalTokens: z.number(),
  cacheReadTokens: z.number(),
  filesChanged: z.number(),
  filesUndone: z.number(),
  isRunning: z.boolean(),
  pendingApprovals: z.number(),
  pendingQuestions: z.number(),
  generationMode: z.enum(GENERATION_MODES),
  assistant: z.enum(ASSISTANT_MODES),
});

const ConversationListEvent = z.object({
  type: z.literal(EVENT_TYPES.CONVERSATION_LIST),
  conversations: z.array(ConversationSummarySchema),
});

const AppSettingsSchema = z.object({
  provider: z.enum(PROVIDER_NAMES),
  defaultModes: z.object({
    claude: z.enum(CHAT_MODES),
    codex: z.enum(CHAT_MODES),
    acp: z.enum(ACP_CHAT_MODES).default(DEFAULT_SETTINGS.defaultModes.acp),
  }),
  thinking: z.enum(THINKING_LEVELS),
  claudeModel: z.string().default(DEFAULT_SETTINGS.claudeModel),
  codexModel: z.string().nullable().default(DEFAULT_SETTINGS.codexModel),
  codexEffort: z.string().nullable().default(DEFAULT_SETTINGS.codexEffort),
  generationMode: z.enum(GENERATION_MODES),
  allowLocalSkills: z.boolean(),
  alwaysAskDependencies: z
    .boolean()
    .default(DEFAULT_SETTINGS.alwaysAskDependencies),
  alwaysAskBlockRemoval: z
    .boolean()
    .default(DEFAULT_SETTINGS.alwaysAskBlockRemoval),
  requestTimeoutMinutes: z
    .literal(REQUEST_TIMEOUT_MINUTES)
    .default(DEFAULT_SETTINGS.requestTimeoutMinutes),
  notifyRequests: z.boolean().default(DEFAULT_SETTINGS.notifyRequests),
  checkpointRetentionDays: z
    .literal(CHECKPOINT_RETENTION_DAYS)
    .default(DEFAULT_SETTINGS.checkpointRetentionDays),
});

/**
 * Server -> chat: the current settings. `builderAvailable` is a read-only
 * capability, not a persisted setting: whether the Builder interface is
 * present, gating the safe-mode toggle in both frontends.
 */
const SettingsUpdateEvent = z.object({
  type: z.literal(EVENT_TYPES.SETTINGS_UPDATE),
  settings: AppSettingsSchema,
  builderAvailable: z.boolean().default(false),
  providers: ProviderStatusMapSchema.optional(),
});

const DiffLineSchema = z.object({
  kind: z.enum(["context", "add", "remove"]),
  text: z.string(),
  oldLine: z.number().optional(),
  newLine: z.number().optional(),
});

const DiffHunkSchema = z.object({
  oldStart: z.number(),
  newStart: z.number(),
  lines: z.array(DiffLineSchema),
});

const DiffPreviewSchema = z.object({
  type: z.literal("diff"),
  path: z.string(),
  relativePath: z.string(),
  isNewFile: z.boolean(),
  added: z.number(),
  removed: z.number(),
  hunks: z.array(DiffHunkSchema),
});

const CommandPreviewSchema = z.object({
  type: z.literal("command"),
  command: z.string(),
  cwd: z.string(),
  effect: z.enum(["adds_dependency", "removes_dependency"]).optional(),
  touches: z.array(z.string()).optional(),
});

const DestructivePreviewSchema = z.object({
  type: z.literal("destructive"),
  operation: z.string(),
  target: z.string(),
  consequence: z.enum(["deletes_data", "removes_code"]),
  confirmText: z.string().optional(),
});

const WebPreviewSchema = z.object({
  type: z.literal("web"),
  url: z.string(),
  host: z.string(),
});

const GenericPreviewSchema = z.object({
  type: z.literal("generic"),
  args: z.record(z.string(), z.unknown()),
});

/**
 * A Builder call the DMS holds until the person confirms it. `details` is the
 * DMS's preview from its refusal, such as a configuration diff or the pages a
 * mapping removes, else the call's own arguments.
 */
const HeldPreviewSchema = z.object({
  type: z.literal("held"),
  operation: z.string(),
  details: JsonValueSchema,
});

/**
 * Another call to a Builder tool the DMS holds a call of. `args` are the
 * call's own, not a preview from the DMS.
 */
const HeldToolPreviewSchema = z.object({
  type: z.literal("held_tool"),
  operation: z.string(),
  args: z.record(z.string(), z.unknown()),
});

const PermissionPreviewSchema = z.discriminatedUnion("type", [
  DiffPreviewSchema,
  CommandPreviewSchema,
  DestructivePreviewSchema,
  WebPreviewSchema,
  GenericPreviewSchema,
  HeldPreviewSchema,
  HeldToolPreviewSchema,
  ActionPreviewSchema,
]);

/**
 * Server -> chat: ask the user to approve a tool call. `alwaysAsk` covers
 * deletions and the always-ask set: no rule is offered and the call is never
 * auto-approved. `ruleOptions` are the scopes the card may offer, narrowest
 * first; an empty list means only this time.
 */
const PermissionRequestEvent = z.object({
  type: z.literal(EVENT_TYPES.PERMISSION_REQUEST),
  conversationId: z.string(),
  requestId: z.string(),
  callId: z.string().optional(),
  toolName: z.string(),
  args: z.unknown(),
  item: ToolItemSchema,
  summary: z.string(),
  kind: z.enum(PERMISSION_KINDS),
  alwaysAsk: z.boolean(),
  preview: PermissionPreviewSchema,
  ruleOptions: z.array(PermissionRuleSchema),
  /** The only user whose answer settles the request: the one an action would run as. */
  answerableBy: z.string().optional(),
  createdAtMs: z.number(),
  expiresAtMs: z.number(),
});

const PermissionExpiredEvent = z.object({
  type: z.literal(EVENT_TYPES.PERMISSION_EXPIRED),
  conversationId: z.string(),
  requestId: z.string(),
  toolName: z.string(),
  item: ToolItemSchema,
  summary: z.string(),
  expiredAtMs: z.number(),
});

/** Another tab (or deny_all) answered the request: drop its card. */
const PermissionResolvedEvent = z.object({
  type: z.literal(EVENT_TYPES.PERMISSION_RESOLVED),
  conversationId: z.string(),
  requestId: z.string(),
  decision: z.enum([...PERMISSION_DECISION_VALUES, "expired"]),
});

const ActiveRuleSchema = z.object({
  id: z.string(),
  kind: z.enum(RULE_KINDS),
  value: z.string(),
  label: z.string(),
  createdAtMs: z.number(),
});

const RulesStateEvent = z.object({
  type: z.literal(EVENT_TYPES.RULES_STATE),
  conversationId: z.string(),
  rules: z.array(ActiveRuleSchema),
});

/**
 * One selectable answer to a question. Mirrors the SDK's AskUserQuestion option
 * shape (label/description, plus an optional preview blob).
 */
const QuestionOptionSchema = z.object({
  label: z.string(),
  description: z.string(),
  preview: z.string().optional(),
});

/**
 * A single question with its choices. Mirrors AskUserQuestionInput's per-question
 * shape (2-4 distinct options; an "Other" free-text answer is always offered by
 * the UI, so it is not encoded here).
 */
export const QuestionSchema = z.object({
  question: z.string(),
  header: z.string(),
  options: z.array(QuestionOptionSchema).min(2).max(4),
});

/**
 * Server -> chat: ask the user to pick answers. Mirrors the permission request
 * round-trip; answered by a QUESTION_RESPONSE keyed by requestId.
 */
const AskQuestionEvent = z.object({
  type: z.literal(EVENT_TYPES.ASK_QUESTION),
  conversationId: z.string(),
  requestId: z.string(),
  questions: z.array(QuestionSchema).min(1).max(4),
  createdAtMs: z.number(),
  expiresAtMs: z.number(),
});

const QuestionExpiredEvent = z.object({
  type: z.literal(EVENT_TYPES.QUESTION_EXPIRED),
  conversationId: z.string(),
  requestId: z.string(),
});

const NoticeEvent = z.object({
  type: z.literal(EVENT_TYPES.NOTICE),
  conversationId: z.string(),
  notice: NoticeSchema,
});

/** A turn's change set was recorded, or its state changed (undone / redone). */
const ChangeSetEvent = z.object({
  type: z.literal(EVENT_TYPES.CHANGE_SET),
  conversationId: z.string(),
  changeSet: ChangeSetSummarySchema,
});

/**
 * After each turn: the running token total of the chat, and the part of it
 * read back from the prompt cache.
 */
const UsageEvent = z.object({
  type: z.literal(EVENT_TYPES.USAGE),
  conversationId: z.string(),
  totalTokens: z.number(),
  cacheReadTokens: z.number(),
  /** The model that answered last; absent until a reply names it. */
  model: z.string().optional(),
});

const HostCommandNavigateEvent = z.object({
  type: z.literal(EVENT_TYPES.HOST_COMMAND_NAVIGATE),
  path: z.string(),
});

/**
 * Server -> chat: the conversation's server-owned follow-up queue, broadcast
 * on every queue change and on re-attach. It is the single source of truth for
 * the client's pending-queue display. Attachments are metadata only.
 */
const QueueStateEvent = z.object({
  type: z.literal(EVENT_TYPES.QUEUE_STATE),
  conversationId: z.string(),
  items: z.array(
    QueuedItemSchema.extend({
      attachments: z.array(SnapshotAttachmentMeta).optional(),
    }),
  ),
});

/**
 * Server -> chat: a queued follow-up the server just dequeued and is about to
 * run. The client renders the user bubble at this point (it did not echo the
 * item locally, since the server owns the queue). Attachments are metadata only.
 */
const UserMessageEchoEvent = z.object({
  type: z.literal(EVENT_TYPES.USER_MESSAGE_ECHO),
  conversationId: z.string(),
  content: z.string(),
  attachments: z.array(SnapshotAttachmentMeta).optional(),
  timestampMs: z.number(),
});

/**
 * Whether Analyst may propose dashboard actions to the socket's user: the DMS
 * serves them its action tools. Sent when the sidecar first learns it, and
 * whenever it changes.
 */
const AnalystActionsEvent = z.object({
  type: z.literal(EVENT_TYPES.ANALYST_ACTIONS),
  canAct: z.boolean(),
});

/** A dashboard action the user confirmed ran: the page that shows its table, named by its data route, reads its data again. */
const DashboardDataChangedEvent = z.object({
  type: z.literal(EVENT_TYPES.DASHBOARD_DATA_CHANGED),
  conversationId: z.string(),
  page: z.string(),
  table: z.string(),
});

/** A value the DMS addressed to the user alone, shown in the chat as a card; the model never receives it. */
const DataResultEvent = z.object({
  type: z.literal(EVENT_TYPES.DATA_RESULT),
  conversationId: z.string(),
  callId: z.string().optional(),
  content: z.string(),
  timestampMs: z.number(),
});

export const AnyServerEvent = z.discriminatedUnion("type", [
  AssistantMessageChunkEvent,
  ToolCallStartEvent,
  ToolCallEndEvent,
  RunDoneEvent,
  RunErrorEvent,
  ConversationClosedEvent,
  RunResumedEvent,
  RunProgressEvent,
  ConversationSnapshotEvent,
  ConversationListEvent,
  SettingsUpdateEvent,
  PermissionRequestEvent,
  AskQuestionEvent,
  HostCommandNavigateEvent,
  QueueStateEvent,
  UserMessageEchoEvent,
  PermissionExpiredEvent,
  PermissionResolvedEvent,
  RulesStateEvent,
  QuestionExpiredEvent,
  ConversationModeEvent,
  NoticeEvent,
  ChangeSetEvent,
  UsageEvent,
  ReloadHoldEvent,
  AnalystActionsEvent,
  DashboardDataChangedEvent,
  DataResultEvent,
]);
export type AnyServerEventType = z.infer<typeof AnyServerEvent>;
export type DataResultEventType = z.infer<typeof DataResultEvent>;
export type RunProgressEventType = z.infer<typeof RunProgressEvent>;
export type ConversationSnapshotEventType = z.infer<
  typeof ConversationSnapshotEvent
>;
export type ConversationListEventType = z.infer<typeof ConversationListEvent>;
export type SettingsUpdateEventType = z.infer<typeof SettingsUpdateEvent>;
export type PermissionRequestEventType = z.infer<typeof PermissionRequestEvent>;
export type QuestionType = z.infer<typeof QuestionSchema>;
export type AskQuestionEventType = z.infer<typeof AskQuestionEvent>;
export type QueueStateEventType = z.infer<typeof QueueStateEvent>;
export type UserMessageEchoEventType = z.infer<typeof UserMessageEchoEvent>;
export type ToolCallEndEventType = z.infer<typeof ToolCallEndEvent>;
export type SnapshotMessageType = z.infer<typeof ConversationSnapshotMessage>;
export type DiffLineType = z.infer<typeof DiffLineSchema>;
export type DiffHunkType = z.infer<typeof DiffHunkSchema>;
export type PermissionPreviewType = z.infer<typeof PermissionPreviewSchema>;
export type DiffPreviewType = z.infer<typeof DiffPreviewSchema>;
export type CommandPreviewType = z.infer<typeof CommandPreviewSchema>;
export type DestructivePreviewType = z.infer<typeof DestructivePreviewSchema>;
export type HeldPreviewType = z.infer<typeof HeldPreviewSchema>;
export type HeldToolPreviewType = z.infer<typeof HeldToolPreviewSchema>;
export type ActiveRuleType = z.infer<typeof ActiveRuleSchema>;
export type ConversationModeType = z.infer<typeof ConversationModeSchema>;
export type ConversationSummaryType = z.infer<typeof ConversationSummarySchema>;
