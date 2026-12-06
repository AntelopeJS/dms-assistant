/**
 * @fileoverview The card of a dashboard action the DMS asks the user to confirm.
 * @vitest-environment jsdom
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import PermissionCard from "../../app/chat/components/PermissionCard.vue";
import { CHAT_I18N_KEY } from "../../app/chat/composables/useChatI18n";
import type { PermissionRequestData } from "../../app/chat/types/permission";
import type { ActionPreview } from "../../app/chat/types/protocol";
import { PERMISSION_PREVIEW_SCHEMA } from "../../app/chat/utils/wire-schemas";
import en from "../../i18n/locales/dms-assistant-panel-en-GB.json";
import { createTestI18n } from "../support/i18n";
import { PANEL_STUBS } from "../support/stubs";

const EDIT: ActionPreview = {
	type: "action",
	proposalId: "p-1",
	expiresAt: "2026-12-01T12:10:00.000Z",
	action: {
		id: "/sales#content#edit",
		label: "Edit",
		kind: "edit",
		destructive: false,
	},
	page: { path: "/sales", title: "Sales" },
	table: { title: "Sales", location: "/api/sales" },
	rows: {
		count: 5,
		named: [
			{ id: "r1", label: "Order 1" },
			{ id: "r2", label: "Order 2" },
			{ id: "r3", label: "Order 3" },
		],
	},
	diff: [
		{
			rowId: "r1",
			label: "Order 1",
			changes: [
				{ field: "status", label: "Status", before: "open", after: null },
			],
		},
	],
};

function requestOf(preview: ActionPreview): PermissionRequestData {
	return {
		requestId: "r-action",
		conversationId: "conv-action-card",
		toolName: "mcp__dms-assistant__execute_action",
		args: { proposalId: preview.proposalId },
		item: {
			type: "mcp_tool",
			server: "dms-assistant",
			tool: "execute_action",
			args: { proposalId: preview.proposalId },
		},
		summary: "Edit on Sales",
		kind: "other",
		alwaysAsk: true,
		preview,
		ruleOptions: [],
		createdAtMs: 0,
		expiresAtMs: 0,
	};
}

const DMS_MESSAGES = {
	page: {
		sales: {
			title: "Sales",
			actions: { archive: "Archive" },
			table: "Orders",
			reason: "Reason",
			notify: "Notify the customer",
		},
	},
};

function mountCard(preview: ActionPreview) {
	const messages = { ...en, ...DMS_MESSAGES };
	return mount(PermissionCard, {
		props: { request: requestOf(preview), isFocused: true },
		global: {
			plugins: [(app) => app.provide(CHAT_I18N_KEY, createTestI18n(messages))],
			stubs: PANEL_STUBS,
		},
	});
}

describe("the card of a dashboard action", () => {
	it("reads the DMS's preview off the wire (fails a schema that drops the action preview, which would show no card)", () => {
		expect(PERMISSION_PREVIEW_SCHEMA.safeParse(EDIT).success).toBe(true);
	});

	it("keeps the dialog's values and the table's title off the wire (fails a schema that strips them, so the card could not show them)", () => {
		const preview: ActionPreview = {
			...EDIT,
			table: { ...EDIT.table, title: "Orders" },
			fields: [{ id: "reason", label: "Reason", value: "Duplicate" }],
		};
		expect(PERMISSION_PREVIEW_SCHEMA.parse(preview)).toEqual(preview);
	});

	it("names the action, its page, three rows and a count, and each change of an edit (fails a card that shows the call's arguments instead)", () => {
		const card = mountCard(EDIT);
		expect(card.find(".perm__title").text()).toBe("Edit on Sales");
		const rows = card.find(".perm__kv");
		expect(rows.findAll("dt").map((cell) => cell.text())).toEqual([
			"5 rows",
			"Order 1 · Status",
		]);
		expect(rows.findAll("dd").map((cell) => cell.text())).toEqual([
			"Order 1, Order 2, Order 3 and 2 more",
			"open → (empty)",
		]);
	});

	it("titles the card from the translated labels and names the table by its title, never its internal id (fails a card that shows `$` keys or `content`)", () => {
		const card = mountCard({
			...EDIT,
			action: { ...EDIT.action, label: "$page.sales.actions.archive" },
			page: { path: "/sales", title: "$page.sales.title" },
			table: { ...EDIT.table, title: "$page.sales.table" },
		});
		expect(card.find(".perm__title").text()).toBe("Archive on Sales");
		expect(card.find(".perm__sub").text()).toBe("Orders · 5 rows");
		const plain = mountCard({
			...EDIT,
			table: { ...EDIT.table, title: "Open orders" },
		});
		expect(plain.find(".perm__sub").text()).toBe("Open orders · 5 rows");
	});

	it("lists every value of the action's dialog under its label, so the member sees each value they confirm (fails a card that drops the agent's dialog values)", () => {
		const card = mountCard({
			...EDIT,
			diff: undefined,
			fields: [
				{ id: "reason", label: "$page.sales.reason", value: "Duplicate" },
				{ id: "notify", label: "$page.sales.notify", value: true },
				{ id: "note", value: null },
			],
			values: { reason: "Duplicate", priority: 2 },
		});
		const rows = card.find(".perm__kv");
		expect(rows.findAll("dt").map((cell) => cell.text())).toEqual([
			"5 rows",
			"Reason",
			"Notify the customer",
			"note",
			"priority",
		]);
		expect(rows.findAll("dd").map((cell) => cell.text())).toEqual([
			"Order 1, Order 2, Order 3 and 2 more",
			"Duplicate",
			"true",
			"(empty)",
			"2",
		]);
	});

	it("offers no suggestion, since the DMS reads only a confirmation or a refusal (fails a card whose suggestion would be lost)", () => {
		const card = mountCard(EDIT);
		expect(card.text()).not.toContain(en.dms_assistant.panel.approvals.suggest);
	});

	it("confirms only once the user typed the dialog's text, and sends what they typed (fails a card that confirms untyped)", async () => {
		const card = mountCard({
			...EDIT,
			dialog: { confirmText: "ORDERS", tone: "error" },
		});
		expect(card.classes()).toContain("is-danger");
		const confirm = card.find(".perm__allow");
		expect(confirm.attributes("disabled")).toBeDefined();
		await card.find("input.perm__confirm-input").setValue("ORDERS");
		await card.find(".perm__allow").trigger("click");
		expect(card.emitted("answer")).toEqual([
			[{ decision: "allow_once", confirmText: "ORDERS" }],
		]);
	});
});

describe("the card of an action on a translated field", () => {
	it("reads a translated field's changes off the wire with their language (fails a schema that strips `language`, so every language's change would look the same)", () => {
		const preview: ActionPreview = {
			...EDIT,
			diff: [
				{
					rowId: "r1",
					label: "Order 1",
					changes: [
						{
							field: "title",
							label: "Title",
							language: "fr",
							before: "Vieux",
							after: "Neuf",
						},
					],
				},
			],
		};
		expect(PERMISSION_PREVIEW_SCHEMA.parse(preview)).toEqual(preview);
	});

	it("lists a translated field's change once per language, by the language's name (fails a card that shows two identical `Order 1 · Title` lines)", () => {
		const card = mountCard({
			...EDIT,
			diff: [
				{
					rowId: "r1",
					label: "Order 1",
					changes: [
						{
							field: "title",
							label: "Title",
							language: "en",
							before: "Old",
							after: "New",
						},
						{
							field: "title",
							label: "Title",
							language: "fr",
							before: null,
							after: "Neuf",
						},
					],
				},
			],
		});
		const rows = card.find(".perm__kv");
		expect(rows.findAll("dt").map((cell) => cell.text())).toEqual([
			"5 rows",
			"Order 1 · Title (English)",
			"Order 1 · Title (French)",
		]);
		expect(rows.findAll("dd").map((cell) => cell.text())).toEqual([
			"Order 1, Order 2, Order 3 and 2 more",
			"Old → New",
			"(empty) → Neuf",
		]);
	});

	it("lists a translated text an add sends by language once per language (fails a card that shows its raw JSON)", () => {
		const card = mountCard({
			...EDIT,
			action: { ...EDIT.action, kind: "add", label: "Add" },
			rows: { count: 0, named: [] },
			diff: undefined,
			values: { title: { en: "Hello", fr: "Bonjour" }, price: 12 },
		});
		const rows = card.find(".perm__kv");
		expect(rows.findAll("dt").map((cell) => cell.text())).toEqual([
			"title (English)",
			"title (French)",
			"price",
		]);
		expect(rows.findAll("dd").map((cell) => cell.text())).toEqual([
			"Hello",
			"Bonjour",
			"12",
		]);
	});
});
