/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import {
	buttonWithText,
	CONVERSATION_ID,
	createHarness,
	deliver,
	type Harness,
	openPanel,
	sentOfType,
	unmountPanel,
} from "./support/panel-harness";
import {
	COMMAND_REQUEST,
	CONFIGURE_DIFF,
	CONFIGURE_REQUEST,
	DELETE_REQUEST,
	DIFF_REQUEST,
	keydown,
	MAP_REQUEST,
} from "./support/panel-fixtures";

beforeEach(() => {
	localStorage.setItem("dms-assistant-conversation-id", CONVERSATION_ID);
});

afterEach(() => {
	unmountPanel();
	document.body.innerHTML = "";
	localStorage.clear();
	vi.useRealTimers();
});

/** The countdown reads the clock: frozen at the request's creation, it shows the full grace period however slow the run is. */
function freezeClockAt(createdAtMs: number): void {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(createdAtMs);
}

function focusOn(element: Element | undefined): HTMLElement {
	if (!(element instanceof HTMLElement)) throw new Error("nothing to focus");
	element.focus();
	return element;
}

function append(tag: "input" | "div"): HTMLElement {
	const element = document.createElement(tag);
	document.body.append(element);
	return element;
}

/** An empty field of the page beside the panel, or one of the chat's own, about to be typed in. */
const FIELDS: Record<
	string,
	(panel: VueWrapper) => Element | Promise<Element>
> = {
	"an input of the page": () => append("input"),
	"a rich text field of the page": () => {
		const editor = append("div");
		editor.setAttribute("contenteditable", "");
		editor.tabIndex = 0;
		return editor;
	},
	"a composer that holds a draft": async (panel) => {
		const box = panel.find("form.composer textarea");
		await box.setValue("Also rename");
		return box.element;
	},
	"the search of the history": async (panel) => {
		await panel.find('button[aria-label="Conversations"]').trigger("click");
		return panel.find(".cb-drawer__search input").element;
	},
	"a button of the history": async (panel) => {
		await panel.find('button[aria-label="Conversations"]').trigger("click");
		return panel.find('.cb-drawer button[aria-label="Close"]').element;
	},
	"the suggestion to another request": async (panel) => {
		await buttonWithText(panel, "Suggest a change").trigger("click");
		return panel.find(".perm__suggest .u-textarea").element;
	},
};

/** Presses a key as a browser does: Enter and Space click the button they land on unless the page took them. */
function pressLikeBrowser(target: Element, key: string): void {
	const isLeft = target.dispatchEvent(
		new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
	);
	const isClick = isLeft && ["Enter", " "].includes(key);
	if (isClick && target instanceof HTMLButtonElement) target.click();
}

function decisionsOf(harness: Harness): unknown[] {
	return sentOfType(harness, "permission_response").map((msg) => msg.decision);
}

describe("the approvals dock, from the request to the answer", () => {
	it("previews a diff with line numbers and allows a scope with ↵", async () => {
		freezeClockAt(DIFF_REQUEST.createdAtMs);
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, DIFF_REQUEST);
		deliver(harness, COMMAND_REQUEST);
		await nextTick();
		const dock = panel.find(".cb-approve");
		expect(dock.attributes("role")).toBe("alertdialog");
		expect(dock.text()).toContain("Needs your approval · 1 of 2");
		expect(dock.text()).toContain("denies in 4:12");
		expect(panel.find(".perm.is-focused .perm__title").text()).toBe(
			"Edit customer.form.ts",
		);
		expect(panel.findAll(".ln").map((row) => row.text())).toEqual([
			"@@ −42 +42 @@",
			'42−label: "VAT",',
			'42+label: "VAT number",',
		]);
		expect(dock.text()).toContain("Every edit under crm/customers/");
		await panel.findAll(".perm.is-focused .scope-opt input")[2].setValue(true);
		keydown(dock.element, "Enter");
		await nextTick();
		expect(sentOfType(harness, "permission_response")[0]).toEqual({
			type: "permission_response",
			conversationId: CONVERSATION_ID,
			requestId: "r1",
			decision: "allow_rule",
			rule: { kind: "directory", value: "crm/customers/" },
		});
		expect(panel.find(".perm.is-focused .perm__title").text()).toBe(
			"Run pnpm add jsvat",
		);
		expect(panel.find(".perm.is-focused").text()).toContain(
			"adds a dependency · package.json, pnpm-lock.yaml",
		);
	});

	it("moves with J and K, denies with N, and denies everything at once", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, DIFF_REQUEST);
		deliver(harness, COMMAND_REQUEST);
		await nextTick();
		const dock = panel.find(".cb-approve");
		keydown(dock.element, "j");
		await nextTick();
		expect(dock.text()).toContain("2 of 2");
		keydown(dock.element, "k");
		await nextTick();
		expect(dock.text()).toContain("1 of 2");
		keydown(dock.element, "n");
		await nextTick();
		expect(sentOfType(harness, "permission_response")[0]).toMatchObject({
			requestId: "r1",
			decision: "deny",
		});
		deliver(harness, DIFF_REQUEST);
		await nextTick();
		await buttonWithText(
			panel.find(".cb-approve"),
			"Deny both and stop",
		).trigger("click");
		expect(sentOfType(harness, "permission_response").at(-1)).toMatchObject({
			decision: "deny_all",
		});
	});

	it("denies with the user's suggestion", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, DIFF_REQUEST);
		await nextTick();
		await buttonWithText(panel, "Suggest a change").trigger("click");
		await panel
			.find(".u-textarea")
			.setValue("Use the Builder's validation instead");
		await buttonWithText(panel, "Deny and send").trigger("click");
		expect(sentOfType(harness, "permission_response")[0]).toMatchObject({
			decision: "deny",
			feedback: "Use the Builder's validation instead",
		});
	});
});

describe("the approvals dock, from the keyboard", () => {
	it.each([
		["Deny", ["deny"]],
		["Deny both and stop", ["deny_all"]],
		["Deny and send", ["deny"]],
		["Allow edit", ["allow_once"]],
		["Cancel", []],
	])(
		"leaves the keys on the focused %s button to it (fails a dock that allows the request on any Enter)",
		async (label, decisions) => {
			const harness = createHarness();
			const panel = await openPanel(harness);
			deliver(harness, DIFF_REQUEST);
			deliver(harness, COMMAND_REQUEST);
			await nextTick();
			await buttonWithText(panel, "Suggest a change").trigger("click");
			await panel.find(".perm__suggest .u-textarea").setValue("Not here");
			const dock = panel.find(".cb-approve");
			const button = dock
				.findAll("button")
				.find((item) => item.text().replace(/[N↵]$/u, "").trim() === label);
			pressLikeBrowser(focusOn(button?.element), "Enter");
			await nextTick();
			expect(decisionsOf(harness)).toEqual(decisions);
		},
	);

	it.each(Object.keys(FIELDS))(
		"leaves the focus on %s when a request arrives (fails a dock that takes it, so what is typed next answers)",
		async (name) => {
			const harness = createHarness();
			const panel = await openPanel(harness);
			deliver(harness, {
				type: "conversation_list",
				conversations: [
					{
						id: "old",
						title: "Old chat",
						createdAtMs: 1,
						updatedAtMs: 1,
						messageCount: 2,
					},
				],
			});
			if (name === "the suggestion to another request")
				deliver(harness, DIFF_REQUEST);
			await nextTick();
			const field = focusOn(await FIELDS[name]?.(panel));
			deliver(harness, COMMAND_REQUEST);
			await flushPromises();
			expect(document.activeElement).toBe(field);
		},
	);

	it("answers nothing from under the history, which keeps the focus on the dock while it lists no chat (fails a dock whose keys work unseen)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, COMMAND_REQUEST);
		await flushPromises();
		await panel.find('button[aria-label="Conversations"]').trigger("click");
		expect(document.activeElement).toBe(panel.find(".cb-approve").element);
		pressLikeBrowser(panel.find(".cb-approve").element, "Enter");
		expect(decisionsOf(harness)).toEqual([]);
	});

	it("takes the focus from the composer a message was just sent from, so ↵ answers (fails a dock no key reaches)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		focusOn(panel.find("form.composer textarea").element);
		deliver(harness, COMMAND_REQUEST);
		await flushPromises();
		expect(document.activeElement).toBe(panel.find(".cb-approve").element);
		pressLikeBrowser(panel.find(".cb-approve").element, "Enter");
		expect(decisionsOf(harness)).toEqual(["allow_once"]);
	});
});

describe("the approvals dock, held calls and the rules of the chat", () => {
	it("shows a held configuration change with the DMS's preview in full, in a box that scrolls (fails a card that cuts the preview or reads like a removal)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, CONFIGURE_REQUEST);
		await nextTick();
		const card = panel.find(".perm.is-focused");
		expect(card.find(".perm__why").text()).toBe(
			"Changes the project's configuration.",
		);
		const rows = card.find(".perm__kv.is-full");
		expect(rows.findAll("dt").map((cell) => cell.text())).toEqual([
			"plannedChanges[0].path",
			"plannedChanges[0].kind",
			"plannedChanges[0].diff",
			"steps[0].action",
			"steps[0].module",
			"steps[0].version",
		]);
		expect(rows.findAll("dd")[2].text()).toBe(CONFIGURE_DIFF.trim());
	});

	it("names the pages a held mapping removes (fails a card that hides them)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, MAP_REQUEST);
		await nextTick();
		expect(panel.find(".perm.is-focused .perm__why").text()).toBe(
			"Maps the tables and removes the pages orders, customers.",
		);
	});

	it("makes a data loss typed, shows the call's own keepData without a way to change it, and never a chat-wide rule", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, DELETE_REQUEST);
		await nextTick();
		const card = panel.find(".perm.is-danger");
		expect(card.text()).toContain("Data loss");
		expect(card.text()).not.toContain("this chat");
		expect(card.find('input[type="checkbox"]').exists()).toBe(false);
		expect(
			card.findAll(".perm__kv dt, .perm__kv dd").map((cell) => cell.text()),
		).toEqual(["ref", "legacy_coupons", "keepData", "false"]);
		const confirm = buttonWithText(card, "Delete");
		expect(confirm.attributes("disabled")).toBeDefined();
		await card.find(".perm__confirm input").setValue("legacy_coupons");
		await buttonWithText(card, "Delete").trigger("click");
		expect(sentOfType(harness, "permission_response")[0]).toEqual({
			type: "permission_response",
			conversationId: CONVERSATION_ID,
			requestId: "r3",
			decision: "allow_once",
		});
	});

	it("turns an expired request into a card that asks again", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, DIFF_REQUEST);
		deliver(harness, {
			type: "permission_expired",
			requestId: "r1",
			toolName: "Edit",
			item: DIFF_REQUEST.item,
			summary: "Edit customer.form.ts",
			expiredAtMs: Date.now(),
		});
		await nextTick();
		expect(panel.find(".cb-approve").exists()).toBe(false);
		const card = panel.find(".cb-expired");
		expect(card.text()).toContain("Edit file request expired");
		await buttonWithText(card, "Ask again").trigger("click");
		expect(sentOfType(harness, "user_message")[0].content).toContain(
			"Edit customer.form.ts",
		);
		expect(panel.find(".cb-expired").exists()).toBe(false);
	});

	it("lists the rules allowed in this chat and revokes one", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, DIFF_REQUEST);
		deliver(harness, {
			type: "rules_state",
			rules: [
				{
					id: "rule-1",
					kind: "command",
					value: "pnpm test",
					label: "Commands starting pnpm test",
					createdAtMs: 1,
				},
			],
		});
		await nextTick();
		const rules = panel.find(".cb-approve .cb-rules");
		expect(rules.text()).toContain("Commands starting pnpm test");
		await buttonWithText(rules, "Revoke").trigger("click");
		expect(sentOfType(harness, "revoke_rule")).toEqual([
			{
				type: "revoke_rule",
				conversationId: CONVERSATION_ID,
				ruleId: "rule-1",
			},
		]);
	});

	it("closes the history that Review approvals opened once the request arrives (fails a history left over the card)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		harness.session.panel.close();
		await nextTick();
		harness.session.intents.push({ kind: "approvals" });
		harness.session.panel.open();
		await nextTick();
		expect(panel.find(".cb-drawer").exists()).toBe(true);
		deliver(harness, COMMAND_REQUEST);
		await nextTick();
		await nextTick();
		expect(panel.find(".cb-drawer").exists()).toBe(false);
		expect(panel.find(".perm").exists()).toBe(true);
	});
});
