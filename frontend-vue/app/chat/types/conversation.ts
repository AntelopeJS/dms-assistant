import type { ACTIVITY_KINDS } from "../constants/run-status";
import type { PendingAttachment } from "../utils/attachments";
import type { JsonValue } from "./json";
import type {
	AllowedBy,
	AssistantMode,
	Notice,
	ProviderName,
	QuestionAnswerRecord,
	Scope,
	ToolOutcome,
} from "./protocol";
import type { ToolItem } from "./tool-item";

export type ToolStatus = "pending" | "success" | "error";
export type ActivityKind = (typeof ACTIVITY_KINDS)[keyof typeof ACTIVITY_KINDS];

/**
 * What a tool row shows. `waiting` and `running` are derived by the chat (an
 * open call, with or without a pending request); the rest come from the
 * sidecar's `outcome`.
 */
export type ToolRowState =
	| "done"
	| "running"
	| "waiting"
	| "denied"
	| "blocked"
	| "failed"
	| "stopped"
	| "held";

/**
 * A file attached to a user message. `dataUrl` is only present for messages
 * sent in this session (drives the image thumbnail); after a reload the
 * snapshot carries just the metadata, so it is absent.
 */
export interface MessageAttachment {
	name: string;
	mimeType: string;
	size: number;
	dataUrl?: string;
}

export interface UserMessage {
	id: string;
	role: "user";
	content: string;
	attachments?: MessageAttachment[];
	isUnsent?: boolean;
	/** The page the message was sent from, known for messages of this session. */
	pagePath?: string;
	timestampMs: number;
}

export interface AssistantMessage {
	id: string;
	role: "assistant";
	content: string;
	timestampMs: number;
}

/** Why a run stopped or a message could not be sent, with a way to retry. */
export interface ErrorMessage {
	id: string;
	role: "error";
	content: string;
	/** Set for the chat's own errors: translated at render time. */
	contentKey?: string;
	isRetryable: boolean;
	/** True when only this tab knows of it: a retry resends locally. */
	isLocal?: boolean;
	timestampMs: number;
}

export interface NoticeMessage {
	id: string;
	role: "notice";
	notice: Notice;
	timestampMs: number;
}

/** Where a turn's change set is drawn: its summary lives in the change set map. */
export interface ChangeSetMessage {
	id: string;
	role: "change_set";
	changeSetId: string;
	timestampMs: number;
}

export interface QuestionAnswerMessage {
	id: string;
	role: "question_answer";
	answers: QuestionAnswerRecord[];
	timestampMs: number;
}

/**
 * A value the DMS addressed to the user alone: only the user sees it, the AI
 * never received it. `content` is the text the DMS sent, JSON for a computation.
 */
export interface DataResultMessage {
	id: string;
	role: "data_result";
	content: string;
	callId?: string;
	timestampMs: number;
}

/**
 * What the running turn is doing, as last reported by the sidecar.
 * `receivedAtMs` is the local time of that report, from which the elapsed and
 * quiet durations keep counting until the next one.
 */
export interface RunProgress {
	activity: ActivityKind;
	/** The call a `writing` or `tool` activity is on. */
	item?: ToolItem;
	/** What a `retrying` activity says. */
	detail?: string;
	elapsedMs: number;
	idleMs: number;
	receivedAtMs: number;
}

export interface ToolCallMessage {
	id: string;
	role: "tool";
	callId: string;
	/** The provider's own name for the call, as the raw view shows it. */
	toolName: string;
	/** The call as an item: what the chat draws. */
	item: ToolItem;
	args?: JsonValue;
	result?: JsonValue;
	status: ToolStatus;
	outcome?: ToolOutcome;
	allowedBy?: AllowedBy;
	changeSetId?: string;
	timestampMs: number;
	endedAtMs?: number;
}

export type ConversationMessage =
	| UserMessage
	| AssistantMessage
	| ToolCallMessage
	| ErrorMessage
	| NoticeMessage
	| ChangeSetMessage
	| QuestionAnswerMessage
	| DataResultMessage;

export interface QueuedMessage {
	id: string;
	content: string;
	attachments: PendingAttachment[];
}

/** How a saved prompt started a conversation: run by the member, or by its schedule. */
type ConversationOriginKind = "saved" | "scheduled";

/** The saved prompt a conversation was started to run. */
export interface ConversationOrigin {
	kind: ConversationOriginKind;
	promptId: string;
	promptName: string;
}

export interface ConversationSummary {
	id: string;
	title: string;
	createdAtMs: number;
	updatedAtMs: number;
	messageCount: number;
	provider?: ProviderName;
	totalTokens?: number;
	/** The part of `totalTokens` read back from the prompt cache. */
	cacheReadTokens?: number;
	filesChanged?: number;
	filesUndone?: number;
	isRunning?: boolean;
	pendingApprovals?: number;
	pendingQuestions?: number;
	generationMode?: Scope;
	assistant?: AssistantMode;
	origin?: ConversationOrigin;
}

/** The page the dashboard shows, which the composer's chip names. */
export interface CurrentPage {
	path: string;
	title?: string;
}
