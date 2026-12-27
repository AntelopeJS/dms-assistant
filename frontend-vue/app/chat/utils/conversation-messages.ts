import {
	MESSAGE_ROLES,
	STORED_ERROR_ROLE,
	STORED_TOOL_RESULT_ROLE,
	STORED_TOOL_USE_ROLE,
	TOOL_STATUS,
} from "../constants/conversation";
import type {
	AssistantMessage,
	ConversationMessage,
	DataResultMessage,
	ErrorMessage,
	MessageAttachment,
	ToolCallMessage,
	ToolStatus,
	UserMessage,
} from "../types/conversation";
import type { JsonValue } from "../types/json";
import type { SnapshotMessage, ToolOutcome } from "../types/protocol";
import type { ToolItem } from "../types/tool-item";
import { newUuid } from "./ids";
import { JSON_VALUE_SCHEMA, toJsonObject } from "./json";

const STOPPED_OUTCOME: ToolOutcome = "stopped";

function statusOfOutcome(outcome: ToolOutcome): ToolStatus {
	switch (outcome) {
		case "done":
		case "held":
			return TOOL_STATUS.SUCCESS;
		case "failed":
		case "denied":
		case "blocked":
		case "stopped":
			return TOOL_STATUS.ERROR;
	}
}

export function buildUserMessage(
	content: string,
	attachments?: MessageAttachment[],
	pagePath?: string,
	timestampMs: number = Date.now(),
): UserMessage {
	return {
		id: newUuid(),
		role: MESSAGE_ROLES.USER,
		content,
		attachments,
		pagePath,
		timestampMs,
	};
}

export function buildAssistantMessage(
	content: string,
	timestampMs: number = Date.now(),
): AssistantMessage {
	return {
		id: newUuid(),
		role: MESSAGE_ROLES.ASSISTANT,
		content,
		timestampMs,
	};
}

export function buildErrorMessage(
	content: string,
	isRetryable: boolean,
	timestampMs: number = Date.now(),
): ErrorMessage {
	return {
		id: newUuid(),
		role: MESSAGE_ROLES.ERROR,
		content,
		isRetryable,
		timestampMs,
	};
}

export function buildDataResultMessage(
	content: string,
	callId: string | undefined,
	timestampMs: number = Date.now(),
): DataResultMessage {
	return {
		id: newUuid(),
		role: MESSAGE_ROLES.DATA_RESULT,
		content,
		callId,
		timestampMs,
	};
}

/** An error the chat raises itself, translated when drawn. */
export function buildLocalError(
	contentKey: string,
	isRetryable = true,
): ErrorMessage {
	return {
		...buildErrorMessage("", isRetryable),
		contentKey,
		isLocal: true,
	};
}

function normalizeToolStatus(raw: string | undefined): ToolStatus {
	if (raw === TOOL_STATUS.SUCCESS) return TOOL_STATUS.SUCCESS;
	if (raw === TOOL_STATUS.ERROR) return TOOL_STATUS.ERROR;
	return TOOL_STATUS.PENDING;
}

/** The status a closed call reports: its outcome's, else the wire status. */
export function closedStatus(
	outcome: ToolOutcome | undefined,
	status: string | undefined,
): ToolStatus {
	if (outcome !== undefined) return statusOfOutcome(outcome);
	const normalized = normalizeToolStatus(status);
	return normalized === TOOL_STATUS.PENDING ? TOOL_STATUS.SUCCESS : normalized;
}

/** A stored call's arguments or result: the JSON it was, else its text. */
function parseStoredValue(raw: string): JsonValue {
	try {
		const parsed = JSON_VALUE_SCHEMA.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : raw;
	} catch {
		return raw;
	}
}

function isOpenTool(msg: ConversationMessage): msg is ToolCallMessage {
	return (
		msg.role === MESSAGE_ROLES.TOOL &&
		msg.outcome === undefined &&
		msg.status === TOOL_STATUS.PENDING
	);
}

/** Calls a finished turn left open: it ended before they did. */
export function settleOpenTools(
	list: ConversationMessage[],
): ConversationMessage[] {
	if (!list.some(isOpenTool)) return list;
	return list.map((msg) => {
		if (!isOpenTool(msg)) return msg;
		return { ...msg, status: TOOL_STATUS.ERROR, outcome: STOPPED_OUTCOME };
	});
}

interface SnapshotBuild {
	out: ConversationMessage[];
	toolByCallId: Map<string, ToolCallMessage>;
}

/** The item of a stored call whose snapshot sent none: a generic tool. */
function fallbackItem(toolName: string, args: JsonValue | undefined): ToolItem {
	return { type: "tool", name: toolName, args: toJsonObject(args) };
}

function toolFromUse(snap: SnapshotMessage): ToolCallMessage | null {
	if (snap.callId === undefined || snap.toolName === undefined) return null;
	const args = parseStoredValue(snap.content);
	return {
		id: newUuid(),
		role: MESSAGE_ROLES.TOOL,
		callId: snap.callId,
		toolName: snap.toolName,
		item: snap.item ?? fallbackItem(snap.toolName, args),
		args,
		status: TOOL_STATUS.PENDING,
		allowedBy: snap.allowedBy,
		timestampMs: snap.timestampMs,
	};
}

function closeFromResult(tool: ToolCallMessage, snap: SnapshotMessage): void {
	tool.result = parseStoredValue(snap.content);
	tool.status = closedStatus(snap.outcome, snap.status);
	tool.outcome = snap.outcome;
	tool.allowedBy = snap.allowedBy ?? tool.allowedBy;
	tool.changeSetId = snap.changeSetId;
	tool.endedAtMs = snap.timestampMs;
}

function addToolUse(build: SnapshotBuild, snap: SnapshotMessage): void {
	const tool = toolFromUse(snap);
	if (tool === null) return;
	build.out.push(tool);
	build.toolByCallId.set(tool.callId, tool);
}

function addToolResult(build: SnapshotBuild, snap: SnapshotMessage): void {
	if (snap.callId === undefined) return;
	const existing = build.toolByCallId.get(snap.callId);
	if (existing !== undefined) {
		closeFromResult(existing, snap);
		return;
	}
	const orphan = toolFromUse({ ...snap, toolName: snap.toolName ?? "" });
	if (orphan === null) return;
	closeFromResult(orphan, snap);
	build.out.push(orphan);
}

function addUser(build: SnapshotBuild, snap: SnapshotMessage): void {
	build.out.push(
		buildUserMessage(
			snap.content,
			snap.attachments,
			undefined,
			snap.timestampMs,
		),
	);
}

function addAssistant(build: SnapshotBuild, snap: SnapshotMessage): void {
	build.out.push(buildAssistantMessage(snap.content, snap.timestampMs));
}

function addError(build: SnapshotBuild, snap: SnapshotMessage): void {
	build.out.push(
		buildErrorMessage(snap.content, snap.isRetryable ?? true, snap.timestampMs),
	);
}

function addNotice(build: SnapshotBuild, snap: SnapshotMessage): void {
	if (snap.notice === undefined) return;
	build.out.push({
		id: newUuid(),
		role: MESSAGE_ROLES.NOTICE,
		notice: snap.notice,
		timestampMs: snap.timestampMs,
	});
}

function addChangeSet(build: SnapshotBuild, snap: SnapshotMessage): void {
	if (snap.changeSetId === undefined) return;
	build.out.push({
		id: newUuid(),
		role: MESSAGE_ROLES.CHANGE_SET,
		changeSetId: snap.changeSetId,
		timestampMs: snap.timestampMs,
	});
}

function addQuestionAnswer(build: SnapshotBuild, snap: SnapshotMessage): void {
	if (snap.answers === undefined || snap.answers.length === 0) return;
	build.out.push({
		id: newUuid(),
		role: MESSAGE_ROLES.QUESTION_ANSWER,
		answers: snap.answers,
		timestampMs: snap.timestampMs,
	});
}

function addDataResult(build: SnapshotBuild, snap: SnapshotMessage): void {
	build.out.push(
		buildDataResultMessage(snap.content, snap.callId, snap.timestampMs),
	);
}

const SNAPSHOT_BUILDERS: ReadonlyMap<
	string,
	(build: SnapshotBuild, snap: SnapshotMessage) => void
> = new Map([
	[MESSAGE_ROLES.USER, addUser],
	[MESSAGE_ROLES.ASSISTANT, addAssistant],
	[STORED_ERROR_ROLE, addError],
	[STORED_TOOL_USE_ROLE, addToolUse],
	[STORED_TOOL_RESULT_ROLE, addToolResult],
	[MESSAGE_ROLES.NOTICE, addNotice],
	[MESSAGE_ROLES.CHANGE_SET, addChangeSet],
	[MESSAGE_ROLES.QUESTION_ANSWER, addQuestionAnswer],
	[MESSAGE_ROLES.DATA_RESULT, addDataResult],
]);

/**
 * The stored transcript as the chat draws it. Calls left open stay open: the
 * turn may be resuming, and the row tells running from stopped by whether it
 * is.
 */
export function snapshotToMessages(
	snapshot: readonly SnapshotMessage[],
): ConversationMessage[] {
	const build: SnapshotBuild = { out: [], toolByCallId: new Map() };
	for (const item of snapshot) SNAPSHOT_BUILDERS.get(item.role)?.(build, item);
	return build.out;
}

function isSameMessage(
	old: ConversationMessage,
	message: ConversationMessage,
): boolean {
	return (
		old.timestampMs === message.timestampMs &&
		JSON.stringify({ ...old, id: message.id }) === JSON.stringify(message)
	);
}

/**
 * `next`, with each message that says what `previous` says at its place
 * replaced by that one, so the chat draws only what changed.
 */
export function keepUnchanged(
	previous: readonly ConversationMessage[],
	next: readonly ConversationMessage[],
): ConversationMessage[] {
	return next.map((message, index) => {
		const old = previous[index];
		return old !== undefined && isSameMessage(old, message) ? old : message;
	});
}
