import { describe, expect, it } from "vitest";
import type {
	ConversationMessage,
	RunProgress,
	ToolCallMessage,
} from "../../app/chat/types/conversation";
import type { ToolItem } from "../../app/chat/types/tool-item";
import { snapshotToMessages } from "../../app/chat/utils/conversation-messages";
import { buildRenderItems } from "../../app/chat/utils/render-items";
import { describeActivity } from "../../app/chat/utils/run-status";
import { latestTodos } from "../../app/chat/utils/todos";
import {
	NOTICE_SCHEMA,
	TOOL_ITEM_SCHEMA,
} from "../../app/chat/utils/wire-schemas";

const echo = (key: string): string => key;

function call(id: string, item: ToolItem): ToolCallMessage {
	return {
		id,
		role: "tool",
		callId: id,
		toolName: "provider-name",
		item,
		status: "pending",
		timestampMs: 0,
	};
}

function progress(overrides: Partial<RunProgress>): RunProgress {
	return {
		activity: "thinking",
		elapsedMs: 0,
		idleMs: 0,
		receivedAtMs: 0,
		...overrides,
	};
}

describe("the steps dock reads the latest todo item, whatever the call is named", () => {
	it("takes the steps of the last todo item, keeping an unknown status pending and dropping an empty step (fails when the first update wins)", () => {
		const messages: ConversationMessage[] = [
			call("a", {
				type: "todo",
				todos: [{ content: "old", status: "completed" }],
			}),
			call("b", {
				type: "todo",
				todos: [
					{ content: "new", activeForm: "Doing new", status: "in_progress" },
					{ content: "later", status: "blocked" },
					{ content: "", status: "pending" },
				],
			}),
			call("c", { type: "command", command: "ls" }),
		];
		expect(latestTodos(messages)).toEqual([
			{ content: "new", activeForm: "Doing new", status: "in_progress" },
			{ content: "later", activeForm: "later", status: "pending" },
		]);
	});

	it("is empty when no call is a todo item (fails when a call named TodoWrite counts)", () => {
		expect(
			latestTodos([
				{
					...call("a", { type: "tool", name: "TodoWrite", args: {} }),
					args: { todos: [{ content: "x", status: "pending" }] },
				},
			]),
		).toEqual([]);
	});
});

describe("the stream draws plan and todo items apart from the other calls", () => {
	it("draws a plan item as a card and leaves a todo item to the dock (fails when either joins a tool cluster)", () => {
		const items = buildRenderItems([
			call("t", { type: "todo", todos: [] }),
			call("p", { type: "plan", plan: "1. Go" }),
			call("c", { type: "command", command: "ls" }),
		]);
		expect(items.map((item) => item.kind)).toEqual(["plan", "tools"]);
	});
});

describe("the run line names the call from its item", () => {
	const item: ToolItem = { type: "command", command: "pnpm dev" };

	it("names the call of a writing or tool activity by its verb", () => {
		expect(describeActivity(progress({ activity: "tool", item }), echo)).toBe(
			"dms_assistant.panel.activity.tool · dms_assistant.tools.run_command…",
		);
		expect(
			describeActivity(progress({ activity: "writing", item }), echo),
		).toBe(
			"dms_assistant.panel.activity.writing · dms_assistant.tools.run_command…",
		);
	});

	it("shows the detail of a retry, and never the detail of a tool (fails when a tool activity prints a raw name)", () => {
		expect(
			describeActivity(
				progress({ activity: "retrying", detail: "attempt 2" }),
				echo,
			),
		).toBe("dms_assistant.panel.activity.retrying · attempt 2…");
		expect(
			describeActivity(progress({ activity: "tool", detail: "Bash" }), echo),
		).toBe("dms_assistant.panel.activity.tool…");
	});
});

describe("a stored call is drawn from the item the snapshot sends", () => {
	it("keeps the provider's name and arguments next to the item", () => {
		const [tool] = snapshotToMessages([
			{
				role: "tool_use",
				content: '{"command":"ls"}',
				toolName: "commandExecution",
				item: { type: "command", command: "ls" },
				callId: "c1",
				timestampMs: 1,
			},
		]);
		expect(tool).toMatchObject({
			toolName: "commandExecution",
			item: { type: "command", command: "ls" },
			args: { command: "ls" },
		});
	});

	it("draws a call with no item as a generic tool, never by guessing from its name", () => {
		const [tool] = snapshotToMessages([
			{
				role: "tool_use",
				content: '{"command":"ls"}',
				toolName: "Bash",
				callId: "c1",
				timestampMs: 1,
			},
		]);
		expect(tool).toMatchObject({
			item: { type: "tool", name: "Bash", args: { command: "ls" } },
		});
	});
});

describe("the wire items are checked as they arrive", () => {
	it("rejects an item of a type the chat does not know, and a patch without its kind", () => {
		expect(TOOL_ITEM_SCHEMA.safeParse({ type: "teleport" }).success).toBe(
			false,
		);
		expect(
			TOOL_ITEM_SCHEMA.safeParse({
				type: "file_change",
				changes: [{ path: "a", edit: { type: "patch", diff: "" } }],
			}).success,
		).toBe(false);
	});

	it("needs the item on an expired-permission notice", () => {
		const notice = {
			kind: "permission_expired",
			toolName: "Edit",
			summary: "Edit a.ts",
			timestampMs: 1,
		};
		expect(NOTICE_SCHEMA.safeParse(notice).success).toBe(false);
		expect(
			NOTICE_SCHEMA.safeParse({
				...notice,
				item: { type: "tool", name: "Edit", args: {} },
			}).success,
		).toBe(true);
	});
});
