import { describe, expect, it } from "vitest";
import {
	bareToolName,
	describeTool,
	namedArguments,
	readableToolName,
	TOOL_VERB_KEYS,
	toolVerb,
} from "../../app/chat/utils/tool-lexicon";
import {
	findWaitingRequest,
	toolRowState,
} from "../../app/chat/utils/tool-state";
import type { ToolCallMessage } from "../../app/chat/types/conversation";
import type { JsonObject } from "../../app/chat/types/json";
import type { FileEdit, ToolItem } from "../../app/chat/types/tool-item";
import type { PermissionRequestData } from "../../app/chat/types/permission";
import { permissionCardText } from "../../app/chat/utils/permission-view";

const echo = (key: string): string => key;

const EDIT_ITEM: ToolItem = {
	type: "file_change",
	changes: [
		{
			path: "/repo/crm/customer.form.ts",
			edit: {
				type: "replace",
				steps: [{ oldText: "a", newText: "b", replaceAll: false }],
			},
		},
	],
};

const COMMAND_ITEM: ToolItem = { type: "command", command: "pnpm add jsvat" };

function mcp(
	tool: string,
	args: JsonObject = {},
	server = "dms-assistant",
): ToolItem {
	return { type: "mcp_tool", server, tool, args };
}

function permissionRequest(
	overrides: Partial<PermissionRequestData> = {},
): PermissionRequestData {
	return {
		requestId: "r",
		conversationId: "c",
		toolName: "Edit",
		item: EDIT_ITEM,
		args: {},
		summary: "Use tool: Edit",
		kind: "edit",
		alwaysAsk: false,
		preview: { type: "generic", args: {} },
		ruleOptions: [],
		createdAtMs: 0,
		expiresAtMs: 0,
		...overrides,
	};
}

function tool(overrides: Partial<ToolCallMessage> = {}): ToolCallMessage {
	return {
		id: "m1",
		role: "tool",
		callId: "call-1",
		toolName: "Edit",
		item: EDIT_ITEM,
		args: { file_path: "/repo/crm/customers/customer.form.ts" },
		status: "pending",
		timestampMs: 0,
		...overrides,
	};
}

/** Verb key, icon, target and read-only flag of an item, as a row draws it. */
function drawn(item: ToolItem) {
	const description = describeTool(item);
	return [
		toolVerb(description, echo),
		description.icon,
		description.target,
		description.isReadOnly,
	];
}

function change(path: string, edit: FileEdit): ToolItem {
	return { type: "file_change", changes: [{ path, edit }] };
}

describe("the tool lexicon draws every item type as the table says", () => {
	it("draws a file read by the file's name, as a read", () => {
		expect(
			drawn({ type: "file_read", path: "/repo/src/pages/home.ts" }),
		).toEqual([
			"dms_assistant.tools.read_file",
			"i-ph-file-text",
			"home.ts",
			true,
		]);
	});

	it("tells a write, an edit, a patch and a notebook edit apart by the first change (fails when a patch reads as a write)", () => {
		const path = "/repo/crm/customer.form.ts";
		expect(drawn(change(path, { type: "write", content: "x" }))).toEqual([
			"dms_assistant.tools.write_file",
			"i-ph-pencil-simple-line",
			"customer.form.ts",
			false,
		]);
		expect(drawn(EDIT_ITEM)[0]).toBe("dms_assistant.tools.edit_file");
		expect(
			drawn(change(path, { type: "patch", kind: "add", diff: "" }))[0],
		).toBe("dms_assistant.tools.edit_file");
		expect(drawn(change("/repo/a.ipynb", { type: "notebook" }))).toEqual([
			"dms_assistant.tools.edit_notebook",
			"i-ph-pencil-simple-line",
			"a.ipynb",
			false,
		]);
	});

	it("names the first file of a patch of several (fails when the last change wins)", () => {
		const patch: FileEdit = { type: "patch", kind: "update", diff: "" };
		expect(
			describeTool({
				type: "file_change",
				changes: [
					{ path: "/repo/first.ts", edit: patch },
					{ path: "/repo/second.ts", edit: patch },
				],
			}).target,
		).toBe("first.ts");
	});

	it("draws a file change without a change as an edit with no target", () => {
		expect(drawn({ type: "file_change", changes: [] })).toEqual([
			"dms_assistant.tools.edit_file",
			"i-ph-pencil-simple-line",
			"",
			false,
		]);
	});

	it("draws a command by its text, and never as a read", () => {
		expect(drawn(COMMAND_ITEM)).toEqual([
			"dms_assistant.tools.run_command",
			"i-ph-terminal-window",
			"pnpm add jsvat",
			false,
		]);
	});

	it("shortens a long, multi-line command to one line (fails when a target keeps its newlines)", () => {
		const target = describeTool({
			type: "command",
			command: `echo ${"x".repeat(100)}\nnext`,
		}).target;
		expect(target).toHaveLength(72);
		expect(target.endsWith("…")).toBe(true);
		expect(target).not.toContain("\n");
	});
});

describe("the tool lexicon draws searches and the web as the table says", () => {
	it("draws a search by its scope: names, contents quoted, folder", () => {
		const search = (
			scope: "names" | "contents" | "folder",
			pattern: string,
			path: string,
		): ToolItem => ({ type: "file_search", scope, pattern, path });
		expect(drawn(search("names", " **/*.vue ", "/repo"))).toEqual([
			"dms_assistant.tools.find_files",
			"i-ph-magnifying-glass",
			"**/*.vue",
			true,
		]);
		expect(drawn(search("contents", "vatNumber", "/repo"))).toEqual([
			"dms_assistant.tools.search_code",
			"i-ph-magnifying-glass",
			"“vatNumber”",
			true,
		]);
		expect(drawn(search("folder", "", "/repo/src"))).toEqual([
			"dms_assistant.tools.list_folder",
			"i-ph-folder-simple",
			"/repo/src",
			true,
		]);
		expect(describeTool(search("contents", "  ", "")).target).toBe("");
	});

	it("draws a fetch by host and path, a web search quoted, and only the fetch as a change", () => {
		expect(
			drawn({ type: "web_fetch", url: "https://api.vies.eu/check?x=1" }),
		).toEqual([
			"dms_assistant.tools.fetch_url",
			"i-ph-globe",
			"api.vies.eu/check",
			false,
		]);
		expect(
			describeTool({ type: "web_fetch", url: "https://a.dev/" }).target,
		).toBe("a.dev");
		expect(describeTool({ type: "web_fetch", url: "not a url" }).target).toBe(
			"not a url",
		);
		expect(drawn({ type: "web_search", query: "vies api" })).toEqual([
			"dms_assistant.tools.search_web",
			"i-ph-globe",
			"“vies api”",
			true,
		]);
	});
});

describe("the tool lexicon draws the agent's own steps as the table says", () => {
	it("counts the steps of a todo update, empty or not (fails when an empty list shows no count)", () => {
		const todos = [
			{ content: "a", status: "pending" },
			{ content: "b", status: "completed" },
		];
		expect(drawn({ type: "todo", todos })).toEqual([
			"dms_assistant.tools.update_steps",
			"i-ph-list-checks",
			"2",
			true,
		]);
		expect(describeTool({ type: "todo", todos: [] }).target).toBe("0");
	});

	it("draws a sub-agent by its description, a plan with no target, a skill by its name", () => {
		expect(drawn({ type: "subagent", description: " Audit pages " })).toEqual([
			"dms_assistant.tools.delegate",
			"i-ph-robot",
			"Audit pages",
			false,
		]);
		expect(drawn({ type: "plan", plan: "1. Do it" })).toEqual([
			"dms_assistant.tools.propose_plan",
			"i-ph-list-checks",
			"",
			true,
		]);
		expect(drawn({ type: "skill", name: "dms-pages" })).toEqual([
			"dms_assistant.tools.use_skill",
			"i-ph-books",
			"dms-pages",
			true,
		]);
	});

	it("draws a tool search by the names it selects, without the MCP namespace", () => {
		expect(
			drawn({
				type: "tool_search",
				query: "select:mcp__dms-assistant__list_pages, mcp__dms__page_verify",
			}),
		).toEqual([
			"dms_assistant.tools.search_tools",
			"i-ph-magnifying-glass",
			"list_pages, page_verify",
			true,
		]);
	});
});

describe("the tool lexicon draws MCP and generic tools by name", () => {
	it("reads an MCP tool from its own tables, whatever its server (fails when the table is keyed by the full name)", () => {
		const description = describeTool({
			type: "mcp_tool",
			server: "dms-assistant",
			tool: "builder_add_block",
			args: {
				page: "sales/overview",
				name: "Top customers",
				type: "TopListCard",
			},
		});
		expect(description.verbKey).toBe("add_block");
		expect(description.target).toBe("Top customers · TopListCard");
		expect(description.isReadOnly).toBe(false);
		expect(
			describeTool({
				type: "mcp_tool",
				server: "x",
				tool: "page_verify",
				args: {},
			}).verbKey,
		).toBe("verify_page");
		expect(describeTool(mcp("typecheck")).isReadOnly).toBe(true);
	});

	it("names the target of the assistant's page search and skill reads by the arguments they take (fails a lexicon that reads arguments the tools never get)", () => {
		const target = (tool: string, args: Record<string, string>) =>
			describeTool({ type: "mcp_tool", server: "dms-assistant", tool, args })
				.target;
		expect(
			target("find_pages_using", { filepath: "src/pages/orders.ts" }),
		).toBe("src/pages/orders.ts");
		expect(target("load_skill", { name: "dms-pages" })).toBe("dms-pages");
		expect(
			target("load_skill", { name: "dms-pages", file: "reference.md" }),
		).toBe("reference.md");
	});

	it("covers every Builder tool and the assistant's own", () => {
		const builder = [
			"builder_catalog",
			"builder_delete_page",
			"builder_move_block",
			"builder_delete_resource",
			"builder_remove_field",
			"builder_remove_query",
			"builder_query_templates",
			"builder_preview_query",
		];
		for (const name of [
			...builder,
			"ask_user",
			"typecheck",
			"navigate_to_page",
		])
			expect(describeTool(mcp(name)).verbKey).not.toBeNull();
	});

	it("names the DMS page check, whatever server serves it (fails when page_verify shows its raw name)", () => {
		const description = describeTool({
			type: "mcp_tool",
			server: "dms",
			tool: "page_verify",
			args: { page: "/rentals" },
		});
		expect(toolVerb(description, echo)).toBe("dms_assistant.tools.verify_page");
		expect(description.target).toBe("/rentals");
	});
});

describe("the tool lexicon draws a tool it does not know", () => {
	it("falls back to a readable form of a MCP tool it does not know", () => {
		const description = describeTool({
			type: "mcp_tool",
			server: "other",
			tool: "FetchInvoiceTotals",
			args: { name: "Q3" },
		});
		expect(description.verbKey).toBeNull();
		expect(toolVerb(description, echo)).toBe("Fetch invoice totals");
		expect(description.icon).toBe("i-ph-wrench");
		expect(description.target).toBe("Q3");
		expect(description.isReadOnly).toBe(false);
	});

	it("draws a generic tool from its name and arguments, never from the tables (fails when a generic tool named like a Builder tool borrows its verb)", () => {
		const description = describeTool({
			type: "tool",
			name: "builder_add_block",
			args: { command: "make it", path: "/a/b" },
		});
		expect(description.verbKey).toBeNull();
		expect(toolVerb(description, echo)).toBe("Builder add block");
		expect(description.icon).toBe("i-ph-wrench");
		expect(description.target).toBe("/a/b");
		expect(description.isReadOnly).toBe(false);
	});

	it("readable names and the namespace", () => {
		expect(readableToolName("some_tool")).toBe("Some tool");
		expect(bareToolName("mcp__dms-assistant__ask_user")).toBe("ask_user");
	});

	it("lists named arguments, values on one line", () => {
		expect(namedArguments({ page: "sales", position: { row: 2 } })).toEqual([
			{ name: "page", value: "sales" },
			{ name: "position", value: '{"row":2}' },
		]);
	});

	it("lists every verb an item draws", () => {
		for (const verb of [
			"read_file",
			"write_file",
			"edit_file",
			"edit_notebook",
			"run_command",
			"find_files",
			"search_code",
			"list_folder",
			"fetch_url",
			"search_web",
			"update_steps",
			"delegate",
			"propose_plan",
			"use_skill",
			"search_tools",
		])
			expect(TOOL_VERB_KEYS).toContain(verb);
	});
});

describe("a tool row is in one of eight states", () => {
	it("takes the sidecar's outcome when there is one", () => {
		for (const outcome of [
			"done",
			"failed",
			"denied",
			"blocked",
			"stopped",
			"held",
		] as const)
			expect(toolRowState(tool({ outcome, status: "error" }), true, null)).toBe(
				outcome,
			);
	});

	it("tells running, waiting and stopped apart for an open call", () => {
		const request = permissionRequest({
			requestId: "r1",
			callId: "call-1",
			toolName: "Edit",
		});
		const waiting = findWaitingRequest(tool(), [request]);
		expect(waiting).toEqual({ index: 0, total: 1, requestId: "r1" });
		expect(toolRowState(tool(), true, waiting)).toBe("waiting");
		expect(toolRowState(tool(), true, null)).toBe("running");
		expect(toolRowState(tool(), false, null)).toBe("stopped");
	});

	it("has every file of a Codex patch wait on the patch's one request, and no other call (fails a match on the whole call id, or on its first characters)", () => {
		const request = permissionRequest({
			requestId: "r3",
			callId: "call-1",
			toolName: "fileChange",
		});
		const waitingIds = ["call-1:0", "call-1:1", "call-10:0", "call-2:0"].filter(
			(callId) =>
				findWaitingRequest(tool({ callId, toolName: "fileChange" }), [
					request,
				]) !== null,
		);
		expect(waitingIds).toEqual(["call-1:0", "call-1:1"]);
	});

	it("matches a request without call id by its tool", () => {
		const request = permissionRequest({ requestId: "r2", toolName: "Edit" });
		expect(findWaitingRequest(tool(), [request])?.requestId).toBe("r2");
		expect(
			findWaitingRequest(tool({ toolName: "Bash", item: COMMAND_ITEM }), [
				request,
			]),
		).toBeNull();
	});
});

describe("permission cards are titled from the preview, never the raw tool", () => {
	const t = (key: string, params?: Record<string, string | number>): string =>
		`${key}${params ? JSON.stringify(params) : ""}`;
	const base = {
		requestId: "r",
		conversationId: "c",
		args: {},
		summary: "Use tool: builder_delete_page",
		alwaysAsk: true,
		ruleOptions: [],
		createdAtMs: 0,
		expiresAtMs: 0,
	};

	const deletionText = (target: string) =>
		permissionCardText(
			{
				...base,
				toolName: "mcp__dms-assistant__builder_delete_page",
				item: mcp("builder_delete_page"),
				kind: "destructive",
				preview: {
					type: "destructive",
					operation: "builder_delete_page",
					target,
					consequence: "removes_code",
				},
			},
			t,
		);

	it("names a Builder deletion by what it deletes, or by its verb when the agent did not say what (fails a title that stops at `Delete the page`)", () => {
		const text = deletionText("/home");
		expect(text.title).toBe(
			'dms_assistant.panel.approvals.destructive.delete_page{"target":"/home"}',
		);
		expect(text.sub).toBe(
			"dms_assistant.panel.approvals.consequence_removes_code",
		);
		expect(deletionText("").title).toBe("dms_assistant.tools.delete_page");
	});

	it("titles a generic request with the lexicon, not the summary", () => {
		const text = permissionCardText(
			{
				...base,
				toolName: "mcp__dms-assistant__builder_remove_block",
				item: mcp("builder_remove_block", { path: "home/contactForm" }),
				args: { path: "home/contactForm" },
				kind: "builder",
				preview: { type: "generic", args: {} },
			},
			t,
		);
		expect(text.title).toBe(
			"dms_assistant.tools.remove_block home/contactForm",
		);
		expect(text.sub).toBe("");
	});
});
