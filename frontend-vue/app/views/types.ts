import type { Tone } from "#dms-core/app/types/tone";
import type { ToolItem } from "../chat/types/tool-item";

/** A JSON value: what the module's routes send and answer, and what a project's configuration holds. */
export type JsonValue =
	string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** Claude, Codex, or an ACP agent the sidecar lists: the dashboard never names the latter. */
type AgentId = string;
export type ScopeId = "safe" | "vibe";
export type ApprovalMode = "normal" | "auto" | "acceptEdits" | "plan";
type AssistantState = "ready" | "working" | "waiting";
export type TypecheckOutcome = "passed" | "failed" | "skipped";
type ChangeSetState = "applied" | "undone";
export type ChangeFileStatus = "added" | "modified" | "deleted";
export type DiffLineKind = "context" | "add" | "remove";

export type AllowedBy =
	| "read_auto"
	| "builder_auto"
	| "approved"
	| "rule"
	| "auto_approved"
	| "auto_denied"
	| "blocked"
	| "denied"
	| "expired"
	| "scheduled"
	| "member";

export type ActivityResult =
	| "done"
	| "failed"
	| "denied"
	| "blocked"
	| "stopped"
	| "pending"
	| "expired"
	| "held";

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

/** One file of a diff, as DiffView draws it. */
export interface DiffFile {
	path: string;
	status?: ChangeFileStatus;
	added?: number;
	removed?: number;
	hunks: DiffHunk[];
	isBinary?: boolean;
}

interface ChangeSetFile {
	path: string;
	status: ChangeFileStatus;
	added: number;
	removed: number;
}

export interface ChangeSetSummary {
	id: string;
	number: number;
	conversationId: string;
	title: string;
	createdAtMs: number;
	agent: AgentId;
	scope: ScopeId;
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

export interface ChangeSetDetail {
	changeSet: ChangeSetSummary;
	files: DiffFile[];
	conversationTitle: string;
	pagePath?: string;
}

export interface ListPayload<T> {
	results: T[];
	total: number;
}

export interface ActivityRow {
	_id?: string;
	id: string;
	timestampMs: number;
	tool: string;
	/** The call as an item: absent on rows that no call made, as an undo. */
	item?: ToolItem;
	target: string;
	agent: AgentId;
	allowedBy: AllowedBy;
	result: ActivityResult;
	resultDetail?: string;
	changeSetId?: string;
	changeSetNumber?: number;
	conversationId: string;
	conversationTitle: string;
	durationMs?: number;
	isReadOnly: boolean;
	isAutoFix: boolean;
	added?: number;
	removed?: number;
	expiresAtMs?: number;
}

interface DecisionStep {
	atMs: number;
	label: string;
}

export interface ActivityDiffFile {
	path: string;
	hunks: DiffHunk[];
}

/**
 * `GET /ai/activity/:id`. The contract names the call's (truncated) output
 * `result`, the same key as the row's outcome: both readings are accepted.
 */
export interface ActivityDetailPayload extends Omit<ActivityRow, "result"> {
	args?: Record<string, JsonValue>;
	result?: string;
	output?: string;
	diff?: ActivityDiffFile[];
	decisionTrail?: DecisionStep[];
}

export interface AssistantStatus {
	status: AssistantState;
	provider: AgentId;
	providers?: unknown;
	builderAvailable: boolean;
	mode: ApprovalMode;
	generationMode: ScopeId;
	workingConversations: number;
	pendingApprovals: number;
	pendingQuestions: number;
	port: number;
	version?: string;
	lastError?: string;
	checkpointsAvailable: boolean;
	/** The module's configuration turns the sidecar off. */
	disabled?: boolean;
}

/** One fact of a change set, a row of a DmsKeyValueList. */
export interface Fact {
	id: string;
	label: string;
	value: string;
	tone?: Tone;
}
