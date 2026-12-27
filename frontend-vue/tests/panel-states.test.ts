/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import {
	buttonWithText,
	CONVERSATION_ID,
	createHarness,
	deliver,
	openPanel,
	sendMessage,
	sentOfType,
	unmountPanel,
} from "./support/panel-harness";
import { DIFF_REQUEST, keydown } from "./support/panel-fixtures";

beforeEach(() => {
	localStorage.setItem("dms-assistant-conversation-id", CONVERSATION_ID);
});

afterEach(() => {
	unmountPanel();
	localStorage.clear();
	vi.useRealTimers();
});

describe("the panel's header and empty chat", () => {
	it("invites a first request about the page on screen", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		expect(panel.find(".cb-empty h3").text()).toBe(
			"What should we change on Sales overview?",
		);
		await buttonWithText(panel.find(".cb-suggest"), "Add a chart").trigger(
			"click",
		);
		expect(panel.find<HTMLTextAreaElement>("textarea").element.value).toBe(
			"Add a chart to Sales overview",
		);
		expect(panel.find(".att.is-page").text()).toContain("sales/overview");
		expect(panel.find(".cb__status").text()).toBe("Ready · Claude Code");
	});

	it("says it works with the turn's clock, then waits for the user", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "go");
		deliver(harness, {
			type: "run_progress",
			activity: "tool",
			elapsedMs: 14_000,
			idleMs: 0,
		});
		await nextTick();
		expect(panel.find(".cb__status").text()).toContain("Working · 0:14");
		deliver(harness, DIFF_REQUEST);
		await nextTick();
		expect(panel.find(".cb__status").text()).toContain(
			"Waiting for you · 1 request",
		);
	});

	it("stamps a message with the page unless its chip was removed", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await panel
			.find('button[aria-label="Remove page context"]')
			.trigger("click");
		await sendMessage(panel, "explain");
		expect(sentOfType(harness, "user_message")[0]).toMatchObject({
			content: "explain",
			includePageContext: false,
		});
		expect(panel.find(".cb-user__meta").text()).toContain("sales/overview");
	});
});

describe("notices and errors", () => {
	it("shows an auto-fix turn that can be stopped", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "go");
		deliver(harness, {
			type: "notice",
			notice: {
				kind: "autofix",
				attempt: 1,
				maxAttempts: 2,
				errors: ["TS2339 in top-customers.ts"],
				timestampMs: Date.now(),
			},
		});
		await nextTick();
		const notice = panel.find(".cb-notice");
		expect(notice.text()).toContain("Auto-fix turn 1 of 2.");
		await buttonWithText(notice, "Show error").trigger("click");
		expect(notice.text()).toContain("TS2339");
		await buttonWithText(notice, "Stop auto-fix").trigger("click");
		expect(sentOfType(harness, "stop_autofix")).toHaveLength(1);
	});

	it("says the agent can't run, with no fallback, and points to the settings", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, {
			type: "settings_update",
			settings: {
				provider: "codex",
				defaultModes: { claude: "auto", codex: "normal" },
				thinking: "medium",
				generationMode: "safe",
				allowLocalSkills: false,
			},
			providers: {
				claude: { available: true },
				codex: { available: false, reason: "Sign in with ChatGPT." },
			},
		});
		await nextTick();
		const notice = panel.find(".cb-provider");
		expect(notice.text()).toContain("Codex can't run.");
		expect(panel.find("textarea").attributes("disabled")).toBeDefined();
		await buttonWithText(notice, "Open settings").trigger("click");
		expect(harness.navigate).toHaveBeenCalledWith("/modules/ai/settings");
	});

	it("stops the turn with Esc", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "go");
		keydown(panel.find("textarea").element, "Escape");
		expect(sentOfType(harness, "interrupt_turn")).toHaveLength(1);
	});
});

describe("coming back to a chat", () => {
	const ASKED = { role: "user", content: "Add a chart", timestampMs: 1 };
	const CALL = {
		role: "tool_use",
		content: '{"command":"pnpm test"}',
		toolName: "Bash",
		item: { type: "command", command: "pnpm test" },
		callId: "c1",
		timestampMs: 2,
	};
	const ANSWER = { role: "assistant", content: "Added it.", timestampMs: 3 };

	it("keeps the rows that did not change and draws the others (fails when a new snapshot redraws every row, or when a row keeps what it said before)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, {
			type: "conversation_snapshot",
			messages: [ASKED, CALL, ANSWER],
		});
		await nextTick();
		const [asked, call, answer] = panel
			.findAll(".message-item")
			.map((row) => row.element);

		deliver(harness, {
			type: "conversation_snapshot",
			messages: [
				ASKED,
				CALL,
				{
					role: "tool_result",
					content: "ok",
					callId: "c1",
					status: "success",
					outcome: "done",
					timestampMs: 4,
				},
				ANSWER,
				{ role: "user", content: "Now a table", timestampMs: 5 },
			],
		});
		await nextTick();

		const rows = panel.findAll(".message-item");
		expect(rows).toHaveLength(4);
		expect(rows[0].element).toBe(asked);
		expect(rows[1].element).not.toBe(call);
		expect(rows[1].find(".cb-tool").classes()).toContain("is-done");
		expect(rows[2].element).toBe(answer);
		expect(rows[3].text()).toContain("Now a table");
	});
});

describe("the history drawer", () => {
	const HOUR_MS = 3_600_000;
	const NOON_MS = new Date(2026, 5, 15, 12, 0, 0).getTime();
	const LIST = {
		type: "conversation_list",
		conversations: [
			{
				id: "c-run",
				title: "Add top customers",
				createdAtMs: 1,
				updatedAtMs: NOON_MS,
				messageCount: 4,
				isRunning: true,
				filesChanged: 2,
				totalTokens: 9_600,
			},
			{
				id: "c-old",
				title: "Why is order pending?",
				createdAtMs: 1,
				updatedAtMs: NOON_MS - HOUR_MS,
				messageCount: 2,
				filesChanged: 0,
				filesUndone: 1,
				totalTokens: 1_300,
			},
		],
	};

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(NOON_MS);
	});

	it("opens with ⌘J, pins the running chat, and switches chats", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		document.dispatchEvent(
			new KeyboardEvent("keydown", { key: "j", metaKey: true }),
		);
		deliver(harness, LIST);
		await nextTick();
		const drawer = panel.find(".cb-drawer");
		expect(
			drawer.findAll(".cb-drawer__group").map((group) => group.text()),
		).toEqual(["Active · 1", "Today"]);
		expect(drawer.text()).toContain("9.6k tok");
		expect(drawer.text()).toContain("1 file undone");
		await buttonWithText(drawer, "Why is order pending?").trigger("click");
		expect(sentOfType(harness, "leave_conversation")).toEqual([]);
		expect(sentOfType(harness, "hello").at(-1)).toMatchObject({
			conversationId: "c-old",
		});
	});

	it("deletes at once when the panel closes within the 8 seconds (fails a chat that stops sending before its list goes)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		document.dispatchEvent(
			new KeyboardEvent("keydown", { key: "j", ctrlKey: true }),
		);
		deliver(harness, LIST);
		await nextTick();
		await panel
			.findAll('button[aria-label="Delete conversation"]')[1]
			.trigger("click");
		harness.session.panel.close();
		await nextTick();
		expect(sentOfType(harness, "delete_conversation")).toEqual([
			{ type: "delete_conversation", conversationId: "c-old" },
		]);
	});

	it("deletes after 8 seconds unless undone, and asks first for a running chat", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(NOON_MS);
		const harness = createHarness();
		const panel = await openPanel(harness);
		document.dispatchEvent(
			new KeyboardEvent("keydown", { key: "j", ctrlKey: true }),
		);
		deliver(harness, LIST);
		await nextTick();
		await panel
			.findAll('button[aria-label="Delete conversation"]')[1]
			.trigger("click");
		expect(panel.find(".cb-toast").text()).toContain(
			"Deleted “Why is order pending?”",
		);
		await buttonWithText(panel.find(".cb-toast"), "Undo").trigger("click");
		await vi.advanceTimersByTimeAsync(9_000);
		expect(sentOfType(harness, "delete_conversation")).toEqual([]);
		await panel
			.findAll('button[aria-label="Delete conversation"]')[1]
			.trigger("click");
		await vi.advanceTimersByTimeAsync(9_000);
		expect(sentOfType(harness, "delete_conversation")).toEqual([
			{ type: "delete_conversation", conversationId: "c-old" },
		]);
		await panel
			.findAll('button[aria-label="Delete conversation"]')[0]
			.trigger("click");
		await buttonWithText(panel.find(".u-modal"), "Stop and delete").trigger(
			"click",
		);
		expect(sentOfType(harness, "interrupt_turn")).toEqual([
			{ type: "interrupt_turn", conversationId: "c-run" },
		]);
	});
});

describe("the dashboard can open the panel on a chat", () => {
	it("starts a new chat with a prefilled composer", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		harness.session.startConversation("Add a refund chart");
		await flushPromises();
		expect(panel.find<HTMLTextAreaElement>("textarea").element.value).toBe(
			"Add a refund chart",
		);
		expect(sentOfType(harness, "hello").at(-1)?.conversationId).not.toBe(
			CONVERSATION_ID,
		);
	});

	it("opens a stored chat", async () => {
		const harness = createHarness();
		await openPanel(harness);
		harness.session.openConversation("c-42");
		await nextTick();
		expect(sentOfType(harness, "hello").at(-1)).toMatchObject({
			conversationId: "c-42",
		});
	});
});

describe("the token figure", () => {
	it("shows the tokens the chat added, with cache reads apart and labelled (fails when cache reads swell the main figure)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "Resolve the comments");
		deliver(harness, {
			type: "usage",
			totalTokens: 303_153,
			cacheReadTokens: 261_841,
		});
		await nextTick();
		expect(panel.find(".cb-composer__usage").text()).toBe(
			"41.3k tokens · 261.8k read from cache · this chat",
		);
	});

	it("shows the whole total when the sidecar reports no cache reads (fails when an older sidecar's figure disappears)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "Hi");
		deliver(harness, { type: "usage", totalTokens: 1_300 });
		await nextTick();
		expect(panel.find(".cb-composer__usage").text()).toBe(
			"1.3k tokens · this chat",
		);
	});

	it("lists each chat in the history with the tokens it added (fails when the drawer counts cache reads)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		document.dispatchEvent(
			new KeyboardEvent("keydown", { key: "j", metaKey: true }),
		);
		deliver(harness, {
			type: "conversation_list",
			conversations: [
				{
					id: "c-resolve",
					title: "Resolve the comments",
					createdAtMs: 1,
					updatedAtMs: 2,
					messageCount: 2,
					filesChanged: 0,
					totalTokens: 303_153,
					cacheReadTokens: 261_841,
				},
			],
		});
		await nextTick();
		const drawer = panel.find(".cb-drawer");
		expect(drawer.text()).toContain("41.3k tok");
		expect(drawer.text()).not.toContain("303.2k");
	});
});
