import { describe, expect, it } from "vitest";
import { z } from "zod";
import { MESSAGE_ROLES } from "../app/chat/constants/conversation";
import type {
	ConversationMessage,
	ToolCallMessage,
} from "../app/chat/types/conversation";
import type { PermissionRequestData } from "../app/chat/types/permission";
import { snapshotToMessages } from "../app/chat/utils/conversation-messages";
import { JSON_VALUE_SCHEMA } from "../app/chat/utils/json";
import {
	permissionCardText,
	permissionIcon,
} from "../app/chat/utils/permission-view";
import { buildRenderItems } from "../app/chat/utils/render-items";
import { describeActivity, toActivityKind } from "../app/chat/utils/run-status";
import { isTodoCall, latestTodos } from "../app/chat/utils/todos";
import { describeTool, toolVerb } from "../app/chat/utils/tool-lexicon";
import {
	PERMISSION_KIND_SCHEMA,
	PERMISSION_PREVIEW_SCHEMA,
	PERMISSION_RULE_SCHEMA,
	SNAPSHOT_MESSAGE_SCHEMA,
	TOOL_ITEM_SCHEMA,
} from "../app/chat/utils/wire-schemas";
import { type ProviderWire, readSidecarWire } from "./helpers/sidecar-wire";

const SNAPSHOT = "__snapshots__/tool-call-parity.json";

const echo = (key: string): string => key;

const PROGRESS_SCHEMA = z.object({
	activity: z.string(),
	item: TOOL_ITEM_SCHEMA.optional(),
	detail: z.string().optional(),
});

const PROMPT_SCHEMA = z.object({
	conversationId: z.string(),
	requestId: z.string(),
	callId: z.string().optional(),
	toolName: z.string(),
	item: TOOL_ITEM_SCHEMA,
	args: JSON_VALUE_SCHEMA.optional(),
	summary: z.string(),
	kind: PERMISSION_KIND_SCHEMA,
	alwaysAsk: z.boolean(),
	preview: PERMISSION_PREVIEW_SCHEMA,
	ruleOptions: z.array(PERMISSION_RULE_SCHEMA),
	createdAtMs: z.number(),
	expiresAtMs: z.number(),
});

function isTool(message: ConversationMessage): message is ToolCallMessage {
	return message.role === MESSAGE_ROLES.TOOL;
}

function toolDisplay(tool: ToolCallMessage) {
	const description = describeTool(tool.item);
	return {
		callId: tool.callId,
		verb: toolVerb(description, echo),
		icon: description.icon,
		target: description.target,
		isReadOnly: description.isReadOnly,
		isSteps: isTodoCall(tool),
	};
}

function messagesDisplay(wire: ProviderWire) {
	const messages = snapshotToMessages(
		wire.messages.map((message) => SNAPSHOT_MESSAGE_SCHEMA.parse(message)),
	);
	return {
		tools: messages.filter(isTool).map(toolDisplay),
		steps: latestTodos(messages),
		plans: buildRenderItems(messages).flatMap((item) =>
			item.kind === "plan" ? [item.tool.callId] : [],
		),
	};
}

function progressDisplay(wire: ProviderWire): string[] {
	return wire.progress.map((entry) => {
		const progress = PROGRESS_SCHEMA.parse(entry);
		return describeActivity(
			{
				activity: toActivityKind(progress.activity),
				item: progress.item,
				detail: progress.detail,
				elapsedMs: 0,
				idleMs: 0,
				receivedAtMs: 0,
			},
			echo,
		);
	});
}

function promptDisplay(entry: unknown) {
	const request: PermissionRequestData = PROMPT_SCHEMA.parse(entry);
	return {
		callId: request.callId,
		verb: toolVerb(describeTool(request.item), echo),
		icon: permissionIcon(request),
		card: permissionCardText(request, echo),
	};
}

function providerDisplay(wire: ProviderWire) {
	return {
		...messagesDisplay(wire),
		progress: progressDisplay(wire),
		prompts: wire.prompts.map(promptDisplay),
	};
}

describe("tool call parity", () => {
	it("draws every recorded Claude and Codex call as before", async () => {
		const wire = readSidecarWire();
		const display = {
			claude: providerDisplay(wire.claude),
			codex: wire.codex.map((dump) => ({
				dump: dump.dump,
				...providerDisplay(dump),
				approvals: dump.approvals.map(promptDisplay),
			})),
		};
		await expect(JSON.stringify(display, null, "\t")).toMatchFileSnapshot(
			SNAPSHOT,
		);
	});
});
