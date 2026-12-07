import { z } from "zod";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
} from "../constants/attachments.js";
import { RULE_KINDS } from "../constants/audit.js";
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

export const ROLES = ["chat", "host", "reload"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE = { CHAT: "chat", HOST: "host", RELOAD: "reload" } as const;

export const MESSAGE_TYPES = {
  HELLO: "hello",
  ECHO: "echo",
  ECHO_REPLY: "echo_reply",
  USER_MESSAGE: "user_message",
  PERMISSION_RESPONSE: "permission_response",
  QUESTION_RESPONSE: "question_response",
  HOST_STATE_UPDATE: "host_state_update",
  HOST_NAVIGATION_COMPLETE: "host_navigation_complete",
  HOST_PAGE_BLOCKS: "host_page_blocks",
  LIST_CONVERSATIONS: "list_conversations",
  DELETE_CONVERSATION: "delete_conversation",
  SET_SETTINGS: "set_settings",
  INTERRUPT_TURN: "interrupt_turn",
  QUEUE_ENQUEUE: "queue_enqueue",
  QUEUE_CANCEL: "queue_cancel",
  QUEUE_UPDATE: "queue_update",
  QUEUE_MOVE: "queue_move",
  QUEUE_CLEAR: "queue_clear",
  ACTOR: "actor",
  MEMBER_TOKEN: "member_token",
  MEMBER_AI_CREDENTIAL: "member_ai_credential",
  REVOKE_RULE: "revoke_rule",
  SET_CONVERSATION_MODE: "set_conversation_mode",
  STOP_AUTOFIX: "stop_autofix",
  RETRY_TURN: "retry_turn",
  CHANGE_SET_ACTION: "change_set_action",
  RELOAD_HOLD_APPLIED: "reload_hold_applied",
} as const;

/**
 * Upper bound on how many follow-ups a client may mirror; a guard against a
 * rogue client parking unbounded base64 attachments in sidecar memory.
 */
export const MAX_QUEUED_MESSAGES = 100;

export const PERMISSION_DECISION_VALUES = [
  "allow_once",
  "allow_rule",
  "deny",
  "deny_all",
] as const;

/** "Suggest a change": the user's words become the reason the agent reads. */
export const MAX_DENIAL_FEEDBACK_CHARS = 2000;
/** The longest confirmation text a permission answer carries. */
export const MAX_CONFIRM_TEXT_CHARS = 500;
const MAX_ACTOR_FIELD_CHARS = 200;

export const CHANGE_SET_ACTIONS = ["undo", "redo"] as const;

/**
 * Chat -> server: the opening handshake. `follow` marks a chat that follows
 * the conversation next to the one its socket shows (the command palette's
 * answer): the socket keeps receiving both.
 */
export const ClientHelloMsg = z.object({
  type: z.literal(MESSAGE_TYPES.HELLO),
  role: z.enum(ROLES),
  conversationId: z.string().optional(),
  follow: z.boolean().optional(),
});

export const EchoMsg = z.object({
  type: z.literal(MESSAGE_TYPES.ECHO),
  payload: z.string(),
});

export const ServerEchoReplyMsg = z.object({
  type: z.literal(MESSAGE_TYPES.ECHO_REPLY),
  payload: z.string(),
  serverTimeMs: z.number(),
});

/**
 * Base64 expands 3 raw bytes into 4 chars (plus padding); cap the encoded
 * string itself so the declared `size` can't be spoofed low while `data`
 * smuggles an arbitrarily large payload past validation.
 */
const MAX_ATTACHMENT_BASE64_CHARS =
  Math.ceil((MAX_ATTACHMENT_BYTES * 4) / 3) + 4;

/**
 * A file the user attached to their message. `data` is the raw file bytes
 * base64-encoded (no `data:` prefix); `size` is the pre-encoding byte length.
 * Both are capped so a rogue client can't spend unbounded memory decoding it.
 */
export const AttachmentSchema = z.object({
  name: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(255),
  size: z.number().int().nonnegative().max(MAX_ATTACHMENT_BYTES),
  data: z.string().max(MAX_ATTACHMENT_BASE64_CHARS),
});

const FOCUS_BLOCK_NAME = z.string().min(1).max(500);

/**
 * The mockup block a turn is about, handed over by the mockup editor: the
 * mockup, its page in the spec, the block's path there, and its type.
 */
export const FocusBlockSchema = z.object({
  mockup: FOCUS_BLOCK_NAME,
  page: FOCUS_BLOCK_NAME,
  path: FOCUS_BLOCK_NAME,
  type: FOCUS_BLOCK_NAME.optional(),
});

/**
 * Chat -> server: a user turn. `includePageContext` is false when the user
 * removed the page chip: the turn is sent without the page it was typed on.
 * `focusBlock` is the mockup block the user asked about, when there is one.
 */
export const UserMessageMsg = z.object({
  type: z.literal(MESSAGE_TYPES.USER_MESSAGE),
  conversationId: z.string(),
  content: z.string(),
  attachments: z
    .array(AttachmentSchema)
    .max(MAX_ATTACHMENTS_PER_MESSAGE)
    .optional(),
  includePageContext: z.boolean().optional(),
  focusBlock: FocusBlockSchema.optional(),
});

/**
 * A follow-up the user typed while a turn was running. The `id` is client-minted
 * so cancels and echoes can reference it; attachment bytes are carried so the
 * server-owned queue can run the turn without the client re-sending them.
 */
export const QueuedItemSchema = z.object({
  id: z.string(),
  content: z.string(),
  attachments: z
    .array(AttachmentSchema)
    .max(MAX_ATTACHMENTS_PER_MESSAGE)
    .optional(),
  includePageContext: z.boolean().optional(),
  focusBlock: FocusBlockSchema.optional(),
});

/**
 * Chat -> server: append one follow-up to the conversation's server-owned
 * queue. The server is the sole owner: it stores, broadcasts QUEUE_STATE, and
 * drives the dequeue, so the queue survives reconnects exactly-once.
 */
export const QueueEnqueueMsg = z.object({
  type: z.literal(MESSAGE_TYPES.QUEUE_ENQUEUE),
  conversationId: z.string(),
  item: QueuedItemSchema,
});

/** Chat -> server: drop a not-yet-started follow-up from the server queue. */
export const QueueCancelMsg = z.object({
  type: z.literal(MESSAGE_TYPES.QUEUE_CANCEL),
  conversationId: z.string(),
  id: z.string(),
});

/** Chat -> server: rewrite a not-yet-started follow-up. */
export const QueueUpdateMsg = z.object({
  type: z.literal(MESSAGE_TYPES.QUEUE_UPDATE),
  conversationId: z.string(),
  id: z.string(),
  content: z.string(),
});

/** Chat -> server: move a not-yet-started follow-up to another position. */
export const QueueMoveMsg = z.object({
  type: z.literal(MESSAGE_TYPES.QUEUE_MOVE),
  conversationId: z.string(),
  id: z.string(),
  toIndex: z.number().int().nonnegative(),
});

/** Chat -> server: drop every not-yet-started follow-up. */
export const QueueClearMsg = z.object({
  type: z.literal(MESSAGE_TYPES.QUEUE_CLEAR),
  conversationId: z.string(),
});

/** A standing "allow" for one conversation, never for a whole tool. */
export const PermissionRuleSchema = z.object({
  kind: z.enum(RULE_KINDS),
  value: z.string().min(1),
});

/**
 * Chat -> server: the answer to a permission request. `rule` is required with
 * allow_rule and must be one of the request's ruleOptions.
 */
export const PermissionResponseMsg = z.object({
  type: z.literal(MESSAGE_TYPES.PERMISSION_RESPONSE),
  conversationId: z.string(),
  requestId: z.string(),
  decision: z.enum(PERMISSION_DECISION_VALUES),
  rule: PermissionRuleSchema.optional(),
  feedback: z.string().max(MAX_DENIAL_FEEDBACK_CHARS).optional(),
  /** What the user typed on a card that asks them to type a confirmation. */
  confirmText: z.string().max(MAX_CONFIRM_TEXT_CHARS).optional(),
});

export const RevokeRuleMsg = z.object({
  type: z.literal(MESSAGE_TYPES.REVOKE_RULE),
  conversationId: z.string(),
  ruleId: z.string(),
});

/**
 * Chat -> server: the user's selected answers for an ASK_QUESTION request,
 * aligned by index with the questions[] that were asked. Each entry is the
 * chosen option label or free-text ("Other") answer; `skipped[i]` marks a
 * question the user left to the agent ("Skip, you decide").
 */
export const QuestionResponseMsg = z.object({
  type: z.literal(MESSAGE_TYPES.QUESTION_RESPONSE),
  conversationId: z.string(),
  requestId: z.string(),
  answers: z.array(z.string()),
  skipped: z.array(z.boolean()).optional(),
});

/**
 * Backend -> server, first on every socket: the signed-in user the backend
 * bridged, their tenant and the assistant modes they may run. Sent only by the
 * backend bridge, right after the socket opens; the bridge drops any browser
 * frame of this type.
 */
export const ActorMsg = z.object({
  type: z.literal(MESSAGE_TYPES.ACTOR),
  userId: z.string().max(MAX_ACTOR_FIELD_CHARS),
  name: z.string().max(MAX_ACTOR_FIELD_CHARS),
  tenantId: z.string().max(MAX_ACTOR_FIELD_CHARS),
  isOwner: z.boolean(),
  modes: z.array(z.enum(ASSISTANT_MODES)),
});

/** What a member token lets its holder do on `/dms/mcp`. */
export const MEMBER_TOKEN_SCOPES = ["read", "read-write"] as const;
export type MemberTokenScope = (typeof MEMBER_TOKEN_SCOPES)[number];

/**
 * Backend -> server: the member token the socket's user reads data with on
 * `/dms/mcp`, replaced by a fresh one at each turn and before it expires.
 * Sent only by the backend bridge, which drops any browser frame of this type.
 */
export const MemberTokenMsg = z.object({
  type: z.literal(MESSAGE_TYPES.MEMBER_TOKEN),
  token: z.string().max(MAX_ACTOR_FIELD_CHARS),
  scope: z.enum(MEMBER_TOKEN_SCOPES).optional(),
  expiresAt: z.string().max(MAX_ACTOR_FIELD_CHARS),
});

/** How a member's Claude credential is used: a subscription token or an API key. */
export const MEMBER_CLAUDE_CREDENTIAL_KINDS = [
  "oauth-token",
  "api-key",
] as const;

/** The longest secret a member credential frame carries; the longest real one is a ChatGPT JWT. */
const MAX_AI_SECRET_CHARS = 16_384;

/**
 * The credential a member runs their turns on, linked in the DMS: their own
 * Claude token or key, or their ChatGPT access token for Codex.
 */
export const MemberAiCredentialSchema = z.discriminatedUnion("provider", [
  z.object({
    provider: z.literal("claude"),
    kind: z.enum(MEMBER_CLAUDE_CREDENTIAL_KINDS),
    secret: z.string().min(1).max(MAX_AI_SECRET_CHARS),
  }),
  z.object({
    provider: z.literal("codex"),
    accessToken: z.string().min(1).max(MAX_AI_SECRET_CHARS),
    /** Epoch milliseconds. */
    expiresAt: z.number(),
    /** The ChatGPT account id that goes with the token, when the member's link has one. */
    accountId: z.string().min(1).max(MAX_AI_SECRET_CHARS).optional(),
  }),
]);
export type MemberAiCredential = z.infer<typeof MemberAiCredentialSchema>;

/**
 * Backend -> server: the credential the socket's user runs turns on, sent on
 * stream start and before each turn. `null` says the member has linked no
 * subscription. Sent only by the backend bridge, which drops any browser frame
 * of this type.
 */
export const MemberAiCredentialMsg = z.object({
  type: z.literal(MESSAGE_TYPES.MEMBER_AI_CREDENTIAL),
  credential: MemberAiCredentialSchema.nullable(),
});

/** Chat -> server: the conversation's own approval mode and scope. */
export const SetConversationModeMsg = z.object({
  type: z.literal(MESSAGE_TYPES.SET_CONVERSATION_MODE),
  conversationId: z.string(),
  mode: z.enum(CHAT_MODES).optional(),
  generationMode: z.enum(GENERATION_MODES).optional(),
  assistant: z.enum(ASSISTANT_MODES).optional(),
});

/** Chat -> server: interrupt the running auto-fix turn and skip the rest. */
export const StopAutoFixMsg = z.object({
  type: z.literal(MESSAGE_TYPES.STOP_AUTOFIX),
  conversationId: z.string(),
});

/** Chat -> server: run the conversation's last user message again. */
export const RetryTurnMsg = z.object({
  type: z.literal(MESSAGE_TYPES.RETRY_TURN),
  conversationId: z.string(),
});

export const ChangeSetActionMsg = z.object({
  type: z.literal(MESSAGE_TYPES.CHANGE_SET_ACTION),
  conversationId: z.string().optional(),
  changeSetId: z.string(),
  action: z.enum(CHANGE_SET_ACTIONS),
  includeLater: z.boolean().optional(),
});

/**
 * Reload host -> server: the module applied the `reload_hold` event with this
 * `seq` (the hold or release finished, reloads included).
 */
export const ReloadHoldAppliedMsg = z.object({
  type: z.literal(MESSAGE_TYPES.RELOAD_HOLD_APPLIED),
  seq: z.number().int().nonnegative(),
});

export const HostStateUpdateMsg = z.object({
  type: z.literal(MESSAGE_TYPES.HOST_STATE_UPDATE),
  currentPage: z.object({
    path: z.string(),
    title: z.string().optional(),
  }),
});

/**
 * `blocksWithinMs` announces a `host_page_blocks` report for this path within
 * that time. A host that cannot report block health leaves it out.
 */
export const HostNavigationCompleteMsg = z.object({
  type: z.literal(MESSAGE_TYPES.HOST_NAVIGATION_COMPLETE),
  path: z.string(),
  blocksWithinMs: z.number().int().positive().optional(),
});

export const BLOCK_REPORT_STATUSES = [
  "settled",
  "timeout",
  "superseded",
] as const;

/** The states of a data block that need the agent's attention. */
export const REPORTED_BLOCK_STATES = ["empty", "error", "loading"] as const;

export const PageBlockSchema = z.object({
  path: z.string().optional(),
  type: z.string(),
  state: z.enum(REPORTED_BLOCK_STATES),
});

/**
 * What the dashboard's data blocks showed once the page at `path` stopped
 * changing: how many there are, and the ones not showing data.
 */
export const HostPageBlocksMsg = z.object({
  type: z.literal(MESSAGE_TYPES.HOST_PAGE_BLOCKS),
  path: z.string(),
  status: z.enum(BLOCK_REPORT_STATUSES),
  checked: z.number().int().nonnegative(),
  blocks: z.array(PageBlockSchema),
});

export const ListConversationsMsg = z.object({
  type: z.literal(MESSAGE_TYPES.LIST_CONVERSATIONS),
});

export const DeleteConversationMsg = z.object({
  type: z.literal(MESSAGE_TYPES.DELETE_CONVERSATION),
  conversationId: z.string(),
});

/**
 * Every field optional: a settings change is merged over what is stored, so a
 * client that omits a field, or one provider's default mode, leaves it alone
 * rather than resetting it.
 */
export const SettingsPatchFields = {
  provider: z.enum(PROVIDER_NAMES).optional(),
  defaultModes: z
    .object({
      claude: z.enum(CHAT_MODES).optional(),
      codex: z.enum(CHAT_MODES).optional(),
      acp: z.enum(ACP_CHAT_MODES).optional(),
    })
    .optional(),
  thinking: z.enum(THINKING_LEVELS).optional(),
  claudeModel: z.string().trim().min(1).optional(),
  codexModel: z.string().trim().min(1).nullable().optional(),
  codexEffort: z.string().trim().min(1).nullable().optional(),
  generationMode: z.enum(GENERATION_MODES).optional(),
  allowLocalSkills: z.boolean().optional(),
  alwaysAskDependencies: z.boolean().optional(),
  alwaysAskBlockRemoval: z.boolean().optional(),
  requestTimeoutMinutes: z.literal(REQUEST_TIMEOUT_MINUTES).optional(),
  notifyRequests: z.boolean().optional(),
  checkpointRetentionDays: z.literal(CHECKPOINT_RETENTION_DAYS).optional(),
};

export const SettingsPatchSchema = z.object(SettingsPatchFields);

export const SetSettingsMsg = z.object({
  type: z.literal(MESSAGE_TYPES.SET_SETTINGS),
  ...SettingsPatchFields,
});

/**
 * Sent by the chat when the user hits Stop: gracefully interrupt the running
 * turn (the SDK query) while keeping the conversation session alive.
 */
export const InterruptTurnMsg = z.object({
  type: z.literal(MESSAGE_TYPES.INTERRUPT_TURN),
  conversationId: z.string(),
});

export const AnyClientMessage = z.discriminatedUnion("type", [
  ClientHelloMsg,
  EchoMsg,
  UserMessageMsg,
  PermissionResponseMsg,
  QuestionResponseMsg,
  HostStateUpdateMsg,
  HostNavigationCompleteMsg,
  HostPageBlocksMsg,
  ListConversationsMsg,
  DeleteConversationMsg,
  SetSettingsMsg,
  InterruptTurnMsg,
  QueueEnqueueMsg,
  QueueCancelMsg,
  QueueUpdateMsg,
  QueueMoveMsg,
  QueueClearMsg,
  ActorMsg,
  MemberTokenMsg,
  MemberAiCredentialMsg,
  RevokeRuleMsg,
  SetConversationModeMsg,
  StopAutoFixMsg,
  RetryTurnMsg,
  ChangeSetActionMsg,
  ReloadHoldAppliedMsg,
]);
export type AnyClientMessageType = z.infer<typeof AnyClientMessage>;
export type ClientHelloMsgType = z.infer<typeof ClientHelloMsg>;
export type EchoMsgType = z.infer<typeof EchoMsg>;
export type ServerEchoReplyMsgType = z.infer<typeof ServerEchoReplyMsg>;
export type UserMessageMsgType = z.infer<typeof UserMessageMsg>;
export type AttachmentType = z.infer<typeof AttachmentSchema>;
export type FocusBlockType = z.infer<typeof FocusBlockSchema>;
export type PermissionResponseMsgType = z.infer<typeof PermissionResponseMsg>;
export type QuestionResponseMsgType = z.infer<typeof QuestionResponseMsg>;
export type HostStateUpdateMsgType = z.infer<typeof HostStateUpdateMsg>;
export type HostNavigationCompleteMsgType = z.infer<
  typeof HostNavigationCompleteMsg
>;
export type HostPageBlocksMsgType = z.infer<typeof HostPageBlocksMsg>;
export type PageBlockType = z.infer<typeof PageBlockSchema>;
export type ListConversationsMsgType = z.infer<typeof ListConversationsMsg>;
export type DeleteConversationMsgType = z.infer<typeof DeleteConversationMsg>;
export type SetSettingsMsgType = z.infer<typeof SetSettingsMsg>;
export type InterruptTurnMsgType = z.infer<typeof InterruptTurnMsg>;
export type QueuedItemType = z.infer<typeof QueuedItemSchema>;
export type QueueEnqueueMsgType = z.infer<typeof QueueEnqueueMsg>;
export type QueueCancelMsgType = z.infer<typeof QueueCancelMsg>;
export type PermissionRuleType = z.infer<typeof PermissionRuleSchema>;
export type SettingsPatchType = z.infer<typeof SettingsPatchSchema>;
export type SetConversationModeMsgType = z.infer<typeof SetConversationModeMsg>;
export type ChangeSetActionMsgType = z.infer<typeof ChangeSetActionMsg>;
export type ReloadHoldAppliedMsgType = z.infer<typeof ReloadHoldAppliedMsg>;
export type PermissionDecisionValue =
  (typeof PERMISSION_DECISION_VALUES)[number];
