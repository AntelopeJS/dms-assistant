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
import type { JsonValue } from "../app/chat/types/json";
import { CHANGE_SET, DIFF_REQUEST } from "./support/panel-fixtures";

beforeEach(() => {
	localStorage.setItem("dms-assistant-conversation-id", CONVERSATION_ID);
});

afterEach(() => {
	unmountPanel();
	localStorage.clear();
	vi.useRealTimers();
});

describe("tool rows", () => {
	it("draws each call with the lexicon's words and its state", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "go");
		deliver(harness, {
			type: "tool_call_start",
			callId: "c0",
			toolName: "Read",
			item: { type: "file_read", path: "/a/customer.form.ts" },
			args: { file_path: "/a/customer.form.ts" },
		});
		deliver(harness, {
			type: "tool_call_end",
			callId: "c0",
			status: "success",
			result: "",
			outcome: "done",
		});
		deliver(harness, {
			type: "tool_call_start",
			callId: "c9",
			toolName: "Bash",
			item: { type: "command", command: "pnpm add dayjs" },
			args: { command: "pnpm add dayjs" },
		});
		deliver(harness, {
			type: "tool_call_end",
			callId: "c9",
			status: "error",
			result: "",
			outcome: "denied",
		});
		deliver(harness, {
			type: "tool_call_start",
			callId: "c1",
			toolName: "Edit",
			item: DIFF_REQUEST.item,
			args: { file_path: "/repo/crm/customers/customer.form.ts" },
		});
		deliver(harness, DIFF_REQUEST);
		await nextTick();
		const rows = panel.findAll(".cb-tool");
		expect(
			rows.map((row) => row.classes().find((name) => name.startsWith("is-"))),
		).toEqual(["is-done", "is-denied", "is-waiting"]);
		expect(rows[0].text()).toContain("Read file");
		expect(rows[0].text()).toContain("customer.form.ts");
		expect(rows[2].text()).toContain("1 of 1 · below");
		expect(panel.find(".cb-tools__head").text()).toContain("3 steps");
	});

	it("draws a call the DMS held as a held step, not a failed one (fails a row that reads the held call's error status)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "go");
		deliver(harness, {
			type: "tool_call_start",
			callId: "c0",
			toolName: "mcp__dms__builder_delete_page",
			item: {
				type: "mcp_tool",
				server: "dms",
				tool: "builder_delete_page",
				args: { pageRef: "/home" },
			},
			args: { pageRef: "/home" },
		});
		deliver(harness, {
			type: "tool_call_end",
			callId: "c0",
			status: "error",
			result: "builder_delete_page was not run: no one has confirmed it yet.",
			outcome: "held",
		});
		deliver(harness, { type: "run_done" });
		await nextTick();
		const row = panel.find(".cb-tool");
		expect(row.classes()).toContain("is-held");
		expect(row.text()).toContain("held until you confirm");
		expect(panel.find(".cb-tools").text()).not.toContain("failed");
	});

	it("tones a group whose repeat the person declined as declined, not failed (fails a header that reads the person's denial as a failure)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "go");
		const call = {
			toolName: "mcp__dms__builder_delete_page",
			item: {
				type: "mcp_tool",
				server: "dms",
				tool: "builder_delete_page",
				args: { pageRef: "/home" },
			},
			args: { pageRef: "/home" },
		};
		deliver(harness, { type: "tool_call_start", callId: "c0", ...call });
		deliver(harness, {
			type: "tool_call_end",
			callId: "c0",
			status: "error",
			result: "builder_delete_page was not run: no one has confirmed it yet.",
			outcome: "held",
		});
		deliver(harness, { type: "tool_call_start", callId: "c1", ...call });
		deliver(harness, {
			type: "tool_call_end",
			callId: "c1",
			status: "error",
			result: "Permission denied by user.",
			outcome: "denied",
		});
		deliver(harness, { type: "run_done" });
		await nextTick();
		expect(panel.find(".cb-tools").attributes("data-tone")).toBe("denied");
	});
});

describe("a tool call's raw JSON", () => {
	it("shows the raw JSON of a call on demand", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "go");
		deliver(harness, {
			type: "tool_call_start",
			callId: "c0",
			toolName: "mcp__dms-assistant__builder_add_block",
			item: {
				type: "mcp_tool",
				server: "dms-assistant",
				tool: "builder_add_block",
				args: { name: "Top customers", type: "TopListCard" },
			},
			args: { name: "Top customers", type: "TopListCard" },
		});
		deliver(harness, {
			type: "tool_call_end",
			callId: "c0",
			status: "success",
			result: "ok",
			outcome: "done",
		});
		await nextTick();
		await panel.find(".cb-tool").trigger("click");
		expect(panel.find(".cb-kv").text()).toContain("TopListCard");
		await buttonWithText(panel, "Raw JSON").trigger("click");
		expect(panel.find(".cb-raw").text()).toContain('"type": "TopListCard"');
	});
});

describe("the change set a turn ends with", () => {
	it("ends a turn with its change set: undo, review, then redo", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "go");
		deliver(harness, { type: "change_set", changeSet: CHANGE_SET });
		deliver(harness, { type: "run_done" });
		await nextTick();
		const card = panel.find(".cb-change");
		expect(card.text()).toContain("Change applied · #14");
		expect(card.text()).toContain("2 files changed · 2 Builder operations");
		expect(card.text()).toContain("new");
		await buttonWithText(card, "Review diff").trigger("click");
		expect(harness.navigate).toHaveBeenCalledWith(
			"/modules/ai/changes?set=cs-14",
		);
		await buttonWithText(card, "Undo").trigger("click");
		await flushPromises();
		expect(sentOfType(harness, "change_set_action")).toEqual([
			{
				type: "change_set_action",
				conversationId: CONVERSATION_ID,
				changeSetId: "cs-14",
				action: "undo",
			},
		]);
		deliver(harness, {
			type: "change_set",
			changeSet: { ...CHANGE_SET, state: "undone", stateChangedBy: "Camille" },
		});
		await nextTick();
		expect(panel.find(".cb-change").text()).toContain(
			"Undone · checkpoint 14 restored",
		);
		expect(panel.find(".cb-change").text()).toContain("by Camille");
		await buttonWithText(panel.find(".cb-change"), "Redo").trigger("click");
		expect(sentOfType(harness, "change_set_action").at(-1)).toMatchObject({
			action: "redo",
		});
	});

	it("sends one undo for a double click (fails an Undo that waits for its preview before it counts as busy)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, { type: "change_set", changeSet: CHANGE_SET });
		await nextTick();
		const undo = buttonWithText(panel.find(".cb-change"), "Undo");
		void undo.trigger("click");
		void undo.trigger("click");
		await flushPromises();
		expect(sentOfType(harness, "change_set_action")).toHaveLength(1);
	});

	it("names the conversation of the card in an undo whose preview answers after a switch (fails an undo that reads the active conversation late)", async () => {
		const harness = createHarness();
		let answer: (preview: JsonValue) => void = () => undefined;
		vi.mocked(harness.api.get).mockReturnValueOnce(
			new Promise((resolve) => (answer = resolve)),
		);
		const panel = await openPanel(harness);
		deliver(harness, { type: "change_set", changeSet: CHANGE_SET });
		await nextTick();
		await buttonWithText(panel.find(".cb-change"), "Undo").trigger("click");
		await panel.find('button[aria-label="New conversation"]').trigger("click");
		answer({ conflicts: [], overlaps: { alone: [], withLater: [] } });
		await flushPromises();
		expect(sentOfType(harness, "change_set_action")).toEqual([
			{
				type: "change_set_action",
				conversationId: CONVERSATION_ID,
				changeSetId: "cs-14",
				action: "undo",
			},
		]);
	});
});

describe("an undo that touches later change sets", () => {
	it("asks before undoing a set later ones build on", async () => {
		const harness = createHarness();
		vi.mocked(harness.api.get).mockResolvedValueOnce({
			conflicts: [
				{
					changeSetId: "cs-15",
					number: 15,
					title: "Refund rate",
					files: ["sales/overview.page.ts"],
				},
			],
			overlaps: { alone: ["sales/overview.page.ts"], withLater: [] },
		});
		const panel = await openPanel(harness);
		deliver(harness, { type: "change_set", changeSet: CHANGE_SET });
		await nextTick();
		await buttonWithText(panel.find(".cb-change"), "Undo").trigger("click");
		await flushPromises();
		expect(panel.find(".u-modal").text()).toContain("#15 Refund rate");
		await buttonWithText(panel.find(".u-modal"), "Undo them together").trigger(
			"click",
		);
		expect(sentOfType(harness, "change_set_action")).toEqual([
			{
				type: "change_set_action",
				conversationId: CONVERSATION_ID,
				changeSetId: "cs-14",
				action: "undo",
				includeLater: true,
			},
		]);
	});

	it("names the files whose later lines overlap, sends nothing on Cancel, and lets the undo drop them once the user agrees (fails an undo sent without asking, or refused with no way on)", async () => {
		const harness = createHarness();
		vi.mocked(harness.api.get).mockResolvedValue({
			conflicts: [],
			overlaps: { alone: ["sales/a.ts"], withLater: ["sales/a.ts"] },
		});
		const panel = await openPanel(harness);
		deliver(harness, { type: "change_set", changeSet: CHANGE_SET });
		await nextTick();
		const ask = async () => {
			await buttonWithText(panel.find(".cb-change"), "Undo").trigger("click");
			await flushPromises();
			return panel.find(".u-modal");
		};
		expect((await ask()).findAll("p, li").map((line) => line.text())).toEqual([
			"Undoing change set 14 drops the later lines that overlap its own, in:",
			"sales/a.ts",
		]);
		await buttonWithText(panel.find(".u-modal"), "Cancel").trigger("click");
		expect(sentOfType(harness, "change_set_action")).toEqual([]);
		await buttonWithText(await ask(), "Undo and drop those lines").trigger(
			"click",
		);
		expect(sentOfType(harness, "change_set_action")).toEqual([
			{
				type: "change_set_action",
				conversationId: CONVERSATION_ID,
				changeSetId: "cs-14",
				action: "undo",
				dropOverlaps: true,
			},
		]);
	});
});
