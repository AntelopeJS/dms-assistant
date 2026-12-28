/**
 * @fileoverview The sidecar's wire shapes the chat reads, mirrored by hand like
 * the message types (sidecar/src/protocol). Every field the redesign added is
 * optional here: the chat must keep working against a sidecar that does not
 * send it yet.
 */
import type { MockupBlock } from "../../runtime/assistant-prompt";
import type { CHAT_ROLE, CLIENT_MESSAGE_TYPES } from "../constants/protocol";
import type { JsonObject, JsonValue } from "./json";
import type { ToolItem } from "./tool-item";

/** The providers the chat has its own interface for. */
export type NativeProviderName = "claude" | "codex";
/**
 * A provider's name as the sidecar lists it: a native one, or the name of an
 * ACP agent, which the dashboard only reads from the sidecar's statuses.
 */
export type ProviderName = string;
export type ApprovalMode = "normal" | "auto" | "acceptEdits" | "plan";
export type Scope = "safe" | "vibe";
/**
 * Who the assistant is in a conversation: Builder edits the project, Analyst
 * answers questions about the data the signed-in user may see.
 */
export type AssistantMode = "builder" | "analyst";

export type ToolOutcome =
	"done" | "failed" | "denied" | "blocked" | "stopped" | "held";

export type AllowedBy =
	| "read_auto"
	| "builder_auto"
	| "approved"
	| "rule"
	| "auto_approved"
	| "auto_denied"
	| "blocked"
	| "denied"
	| "expired";

export type RuleKind = "file" | "directory" | "command" | "domain";

export interface PermissionRule {
	kind: RuleKind;
	value: string;
}

export interface ActiveRule extends PermissionRule {
	id: string;
	label: string;
	createdAtMs: number;
}

type DiffLineKind = "context" | "add" | "remove";

export interface DiffLine {
	kind: DiffLineKind;
	text: string;
	oldLine?: number;
	newLine?: number;
}

export interface DiffHunk {
	oldStart: number;
	newStart: number;
	lines: DiffLine[];
}

export interface DiffPreview {
	type: "diff";
	path: string;
	relativePath: string;
	isNewFile: boolean;
	added: number;
	removed: number;
	hunks: DiffHunk[];
}

type CommandEffect = "adds_dependency" | "removes_dependency";

export interface CommandPreview {
	type: "command";
	command: string;
	cwd: string;
	effect?: CommandEffect;
	touches?: string[];
}

type DestructiveConsequence = "deletes_data" | "removes_code";

export interface DestructivePreview {
	type: "destructive";
	operation: string;
	target: string;
	consequence: DestructiveConsequence;
	confirmText?: string;
}

export interface WebPreview {
	type: "web";
	url: string;
	host: string;
}

interface GenericPreview {
	type: "generic";
	args: JsonObject;
}

/**
 * A Builder call the DMS holds until the person confirms it. `details` is the
 * DMS's preview from its refusal, else the call's own arguments.
 */
export interface HeldPreview {
	type: "held";
	operation: string;
	details: JsonValue;
}

/**
 * Another call to a Builder tool the DMS holds a call of. `args` are the
 * call's own, not a preview from the DMS.
 */
interface HeldToolPreview {
	type: "held_tool";
	operation: string;
	args: JsonObject;
}

/** One field an edit changes on one row: one language of it for a translated field. */
interface ActionChange {
	field: string;
	label?: string;
	language?: string;
	before: JsonValue;
	after: JsonValue;
}

/** One value of the action's dialog the agent filled in, with the dialog's label for it. */
interface ActionField {
	id: string;
	label?: string;
	value: JsonValue;
}

/**
 * A dashboard action the DMS asks the user to confirm before it runs it as
 * them, as the DMS previewed it.
 */
export interface ActionPreview {
	type: "action";
	proposalId: string;
	expiresAt: string;
	action: { id: string; label: string; kind: string; destructive: boolean };
	page: { path: string; title?: string };
	table: { title: string; location: string };
	rows: { count: number; named: Array<{ id: string; label: string }> };
	diff?: Array<{ rowId: string; label: string; changes: ActionChange[] }>;
	values?: JsonObject;
	fields?: ActionField[];
	dialog?: {
		title?: string;
		description?: string;
		impact?: Array<{ label: string; count?: number }>;
		confirmText?: string;
		confirmTextCaseInsensitive?: boolean;
		tone?: string;
	};
	undoOf?: string;
}

export type PermissionPreview =
	| ActionPreview
	| DiffPreview
	| CommandPreview
	| DestructivePreview
	| WebPreview
	| GenericPreview
	| HeldPreview
	| HeldToolPreview;

export type PermissionKind =
	"edit" | "command" | "web" | "destructive" | "builder" | "other";

type ChangeSetState = "applied" | "undone";
export type TypecheckOutcome = "passed" | "failed" | "skipped";
export type ChangeSetFileStatus = "added" | "modified" | "deleted";

export interface ChangeSetFile {
	path: string;
	status: ChangeSetFileStatus;
	added: number;
	removed: number;
}

export interface ChangeSetSummary {
	id: string;
	number: number;
	conversationId: string;
	title: string;
	createdAtMs: number;
	agent: ProviderName;
	scope: Scope;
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
	item: ToolItem;
	summary: string;
	timestampMs: number;
}

interface QuestionSkippedNotice {
	kind: "question_skipped";
	header: string;
	timestampMs: number;
}

interface ModelFallbackNotice {
	kind: "model_fallback";
	requestedModel: string;
	usedModel: string;
	timestampMs: number;
}

interface AutoUnavailableNotice {
	kind: "auto_unavailable";
	model: string;
	timestampMs: number;
}

/** The queue had no room for a follow-up, or for the new text of one. */
interface QueueFullNotice {
	kind: "queue_full";
	summary: string;
	timestampMs: number;
}

export type Notice =
	| AutoFixNotice
	| PermissionExpiredNotice
	| QuestionSkippedNotice
	| ModelFallbackNotice
	| AutoUnavailableNotice
	| QueueFullNotice;

export interface ConversationModeState {
	assistant: AssistantMode;
	mode: ApprovalMode;
	generationMode: Scope;
}

export interface QuestionAnswerRecord {
	header: string;
	question: string;
	answer: string | null;
	skipped: boolean;
	isCustom: boolean;
}

export interface WireAttachment {
	name: string;
	mimeType: string;
	size: number;
	data: string;
}

export interface AttachmentMeta {
	name: string;
	mimeType: string;
	size: number;
}

export interface SnapshotMessage {
	role: string;
	content: string;
	toolName?: string;
	/** The call as an item: sent with `tool_use` messages. */
	item?: ToolItem;
	callId?: string;
	status?: string;
	attachments?: AttachmentMeta[];
	isRetryable?: boolean;
	timestampMs: number;
	outcome?: ToolOutcome;
	allowedBy?: AllowedBy;
	changeSetId?: string;
	notice?: Notice;
	answers?: QuestionAnswerRecord[];
}

export interface QueuedItemWire {
	id: string;
	content: string;
	attachments?: AttachmentMeta[];
}

/** The turn's page chip and mockup block: what rides along with a message. */
export interface UserTurnExtras {
	includePageContext?: boolean;
	focusBlock?: MockupBlock;
}

/** A message the chat sends for one conversation. */
interface ConversationRequest<Type extends string> {
	type: Type;
	conversationId: string;
}

export interface HelloMessage {
	type: typeof CLIENT_MESSAGE_TYPES.HELLO;
	role: typeof CHAT_ROLE;
	conversationId: string;
	/** Follows the conversation next to the one the tab's stream shows. */
	follow?: true;
	/** Asks for the conversation list, which comes after the snapshot. */
	list?: true;
	/** The transcript this chat still has: the sidecar sends only what follows. */
	holds?: HeldTranscript;
}

/** A transcript by its length and the digest its snapshot came with. */
export interface HeldTranscript {
	count: number;
	digest: string;
}

export interface UserTurnMessage
	extends
		ConversationRequest<typeof CLIENT_MESSAGE_TYPES.USER_MESSAGE>,
		UserTurnExtras {
	content: string;
	attachments?: WireAttachment[];
}

export interface QueuedItemRequest extends UserTurnExtras {
	id: string;
	content: string;
	attachments?: WireAttachment[];
}

interface QueueEnqueueMessage extends ConversationRequest<
	typeof CLIENT_MESSAGE_TYPES.QUEUE_ENQUEUE
> {
	item: QueuedItemRequest;
}

interface QueueCancelMessage extends ConversationRequest<
	typeof CLIENT_MESSAGE_TYPES.QUEUE_CANCEL
> {
	id: string;
}

interface QueueUpdateMessage extends ConversationRequest<
	typeof CLIENT_MESSAGE_TYPES.QUEUE_UPDATE
> {
	id: string;
	content: string;
}

interface QueueMoveMessage extends ConversationRequest<
	typeof CLIENT_MESSAGE_TYPES.QUEUE_MOVE
> {
	id: string;
	toIndex: number;
}

export interface PermissionResponseMessage extends ConversationRequest<
	typeof CLIENT_MESSAGE_TYPES.PERMISSION_RESPONSE
> {
	requestId: string;
	decision: "allow_once" | "allow_rule" | "deny" | "deny_all";
	rule?: PermissionRule;
	feedback?: string;
	confirmText?: string;
}

export interface QuestionResponseMessage extends ConversationRequest<
	typeof CLIENT_MESSAGE_TYPES.QUESTION_RESPONSE
> {
	requestId: string;
	answers: string[];
	skipped?: boolean[];
}

interface SetConversationModeMessage extends ConversationRequest<
	typeof CLIENT_MESSAGE_TYPES.SET_CONVERSATION_MODE
> {
	assistant?: AssistantMode;
	mode?: ApprovalMode;
	generationMode?: Scope;
}

interface RevokeRuleMessage extends ConversationRequest<
	typeof CLIENT_MESSAGE_TYPES.REVOKE_RULE
> {
	ruleId: string;
}

export interface ChangeSetActionMessage extends ConversationRequest<
	typeof CLIENT_MESSAGE_TYPES.CHANGE_SET_ACTION
> {
	changeSetId: string;
	action: "undo" | "redo";
	includeLater?: true;
	/** Lets an undo drop later lines that overlap the undone ones. */
	dropOverlaps?: true;
}

/** Every message the chat sends to the sidecar. */
export type ClientMessage =
	| HelloMessage
	| UserTurnMessage
	| QueueEnqueueMessage
	| QueueCancelMessage
	| QueueUpdateMessage
	| QueueMoveMessage
	| ConversationRequest<typeof CLIENT_MESSAGE_TYPES.QUEUE_CLEAR>
	| PermissionResponseMessage
	| QuestionResponseMessage
	| SetConversationModeMessage
	| RevokeRuleMessage
	| ChangeSetActionMessage
	| ConversationRequest<typeof CLIENT_MESSAGE_TYPES.RETRY_TURN>
	| ConversationRequest<typeof CLIENT_MESSAGE_TYPES.INTERRUPT_TURN>
	| ConversationRequest<typeof CLIENT_MESSAGE_TYPES.STOP_AUTOFIX>
	| ConversationRequest<typeof CLIENT_MESSAGE_TYPES.DELETE_CONVERSATION>
	| { type: typeof CLIENT_MESSAGE_TYPES.LIST_CONVERSATIONS };
