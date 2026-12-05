import { CONVERSATION_ID } from "./panel-harness";

export const DIFF_REQUEST = {
	type: "permission_request",
	requestId: "r1",
	callId: "c1",
	toolName: "Edit",
	item: {
		type: "file_change",
		changes: [
			{
				path: "/repo/crm/customers/customer.form.ts",
				edit: {
					type: "replace",
					steps: [{ oldText: "a", newText: "b", replaceAll: false }],
				},
			},
		],
	},
	args: { file_path: "/repo/crm/customers/customer.form.ts" },
	summary: "Edit customer.form.ts",
	kind: "edit",
	alwaysAsk: false,
	preview: {
		type: "diff",
		path: "/repo/crm/customers/customer.form.ts",
		relativePath: "crm/customers/customer.form.ts",
		isNewFile: false,
		added: 1,
		removed: 1,
		hunks: [
			{
				oldStart: 42,
				newStart: 42,
				lines: [
					{ kind: "remove", text: 'label: "VAT",' },
					{ kind: "add", text: 'label: "VAT number",' },
				],
			},
		],
	},
	ruleOptions: [
		{ kind: "file", value: "crm/customers/customer.form.ts" },
		{ kind: "directory", value: "crm/customers/" },
	],
	createdAtMs: Date.now(),
	expiresAtMs: Date.now() + 252_000,
};

export const COMMAND_REQUEST = {
	...DIFF_REQUEST,
	requestId: "r2",
	callId: "c2",
	toolName: "Bash",
	item: { type: "command", command: "pnpm add jsvat" },
	args: { command: "pnpm add jsvat" },
	summary: "Run pnpm add jsvat",
	kind: "command",
	preview: {
		type: "command",
		command: "pnpm add jsvat",
		cwd: "/repo",
		effect: "adds_dependency",
		touches: ["package.json", "pnpm-lock.yaml"],
	},
	ruleOptions: [{ kind: "command", value: "pnpm add" }],
};

export const DELETE_REQUEST = {
	...DIFF_REQUEST,
	requestId: "r3",
	callId: "c3",
	toolName: "mcp__dms__builder_delete_resource",
	item: {
		type: "mcp_tool",
		server: "dms",
		tool: "builder_delete_resource",
		args: { ref: "legacy_coupons", keepData: false },
	},
	args: { ref: "legacy_coupons", keepData: false },
	summary: "Delete the table legacy_coupons",
	kind: "destructive",
	alwaysAsk: false,
	preview: {
		type: "destructive",
		operation: "builder_delete_resource",
		target: "legacy_coupons",
		consequence: "deletes_data",
		confirmText: "legacy_coupons",
	},
	ruleOptions: [],
};

export const CONFIGURE_DIFF = `--- a/antelope.config.ts\n+++ b/antelope.config.ts\n${"+    shop: {},\n".repeat(30)}`;

const CONFIGURE_STEPS = [
	{ action: "AddModule", module: "shop", version: "1.0.0" },
];

export const CONFIGURE_REQUEST = {
	...DIFF_REQUEST,
	requestId: "r4",
	callId: "c4",
	toolName: "mcp__dms__builder_configure_project",
	item: {
		type: "mcp_tool",
		server: "dms",
		tool: "builder_configure_project",
		args: { steps: CONFIGURE_STEPS },
	},
	args: { steps: CONFIGURE_STEPS },
	summary: "Configure project",
	kind: "builder",
	preview: {
		type: "held",
		operation: "builder_configure_project",
		details: {
			plannedChanges: [
				{ path: "antelope.config.ts", kind: "modify", diff: CONFIGURE_DIFF },
			],
			steps: CONFIGURE_STEPS,
		},
	},
	ruleOptions: [],
};

export const MAP_REQUEST = {
	...CONFIGURE_REQUEST,
	requestId: "r5",
	callId: "c5",
	toolName: "mcp__dms__builder_map_resources",
	item: {
		type: "mcp_tool",
		server: "dms",
		tool: "builder_map_resources",
		args: { module: "shop", connection: "pg-main", resources: [] },
	},
	args: { module: "shop", connection: "pg-main", resources: [] },
	summary: "Map database tables",
	preview: {
		type: "held",
		operation: "builder_map_resources",
		details: {
			connection: "pg-main",
			module: "shop",
			pagesToRemove: ["orders", "customers"],
			resources: [],
		},
	},
};

export const CHANGE_SET = {
	id: "cs-14",
	number: 14,
	conversationId: CONVERSATION_ID,
	title: "Top customers",
	createdAtMs: Date.now(),
	agent: "claude",
	scope: "safe",
	isAutoFix: false,
	overlapped: false,
	files: [
		{
			path: "sales/overview.page.ts",
			status: "modified",
			added: 14,
			removed: 1,
		},
		{
			path: "sales/queries/top-customers.ts",
			status: "added",
			added: 22,
			removed: 0,
		},
	],
	added: 36,
	removed: 1,
	typecheck: "passed",
	state: "applied",
	approvalsNeeded: 0,
	builderOps: 2,
};

export function keydown(target: Element, key: string): void {
	target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
}
