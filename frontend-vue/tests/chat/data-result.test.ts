/**
 * @fileoverview The card of a value only the user sees: its classifier, how a
 * snapshot and a live event reach the transcript, and how it is drawn.
 * @vitest-environment jsdom
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import DataResultCard from "../../app/chat/components/DataResultCard.vue";
import MessageList from "../../app/chat/components/MessageList.vue";
import type { JsonValue } from "../../app/chat/types/json";
import { useConversation } from "../../app/chat/composables/useConversation";
import { classifyDataResult } from "../../app/chat/utils/data-result";
import { snapshotToMessages } from "../../app/chat/utils/conversation-messages";
import { buildRenderItems } from "../../app/chat/utils/render-items";
import { PANEL_STUBS } from "../support/stubs";
import { createEventBus } from "./event-bus";

const CONVERSATION_ID = "conv-1";

function wrap(
	result: JsonValue,
	extra: Record<string, JsonValue> = {},
): string {
	return JSON.stringify({ result, ...extra });
}

describe("classifying a value addressed to the user", () => {
	it("draws a list of objects as a table whose columns are the union of keys in first-seen order (fails a classifier that takes only the first row's keys)", () => {
		const { view } = classifyDataResult(
			wrap([
				{ city: "Paris", total: 3 },
				{ total: 5, active: true, note: null },
			]),
		);
		expect(view).toEqual({
			kind: "table",
			columns: ["city", "total", "active", "note"],
			rows: [
				["Paris", "3", "", ""],
				["", "5", "true", ""],
			],
		});
	});

	it("draws a flat object as key and value pairs, and a nested one as JSON (fails a classifier that flattens a nested value into '[object Object]')", () => {
		expect(classifyDataResult(wrap({ min: 1, max: 9 })).view).toEqual({
			kind: "pairs",
			pairs: [
				{ key: "min", value: "1" },
				{ key: "max", value: "9" },
			],
		});
		expect(classifyDataResult(wrap({ a: { b: 1 } })).view).toEqual({
			kind: "json",
			text: JSON.stringify({ a: { b: 1 } }, null, 2),
		});
	});

	it("draws a scalar as a figure, null included (fails a classifier that shows null as an empty card)", () => {
		expect(classifyDataResult(wrap(4217090.5)).view).toEqual({
			kind: "figure",
			text: "4217090.5",
		});
		expect(classifyDataResult(wrap("EUR")).view).toEqual({
			kind: "figure",
			text: "EUR",
		});
		expect(classifyDataResult(wrap(null)).view).toEqual({
			kind: "figure",
			text: "null",
		});
	});

	it("draws a list that is not all plain objects as JSON (fails a classifier that tables a list of scalars)", () => {
		expect(classifyDataResult(wrap([1, 2])).view.kind).toBe("json");
		expect(classifyDataResult(wrap([{ a: 1 }, 2])).view.kind).toBe("json");
		expect(classifyDataResult(wrap([])).view.kind).toBe("json");
	});

	it("shows a script's full error by its detail (fails a classifier that reads the failure as a result envelope)", () => {
		expect(
			classifyDataResult(
				JSON.stringify({
					ok: false,
					error: { code: "script_error", detail: "x is not defined" },
				}),
			).view,
		).toEqual({
			kind: "error",
			code: "script_error",
			detail: "x is not defined",
		});
	});

	it("shows the DMS's refusal as an error, by its detail (fails a classifier that knows only a script's failure)", () => {
		expect(
			classifyDataResult(
				JSON.stringify({
					ok: false,
					status: 503,
					error: {
						error: "compute_busy",
						detail: "Too many computations run at once.",
					},
				}),
			).view,
		).toEqual({
			kind: "error",
			code: "compute_busy",
			detail: "Too many computations run at once.",
		});
	});

	it("carries the DMS's warning only when it is a string (fails a classifier that passes a number through as the warning)", () => {
		expect(classifyDataResult(wrap(1, { warning: "Truncated." })).warning).toBe(
			"Truncated.",
		);
		expect(classifyDataResult(wrap(1, { warning: 7 })).warning).toBeUndefined();
	});

	it("falls back to the raw text when it is not JSON (fails a classifier that throws on it or drops it)", () => {
		expect(classifyDataResult("not { json")).toEqual({
			view: { kind: "json", text: "not { json" },
		});
	});
});

describe("a value addressed to the user reaches the transcript", () => {
	it("is drawn from a stored snapshot message, with its call (fails a chat that drops an unknown stored role)", () => {
		const [message] = snapshotToMessages([
			{
				role: "data_result",
				content: wrap(5),
				callId: "call-1",
				timestampMs: 7,
			},
		]);
		expect(message).toMatchObject({
			role: "data_result",
			content: wrap(5),
			callId: "call-1",
			timestampMs: 7,
		});
	});

	it("is drawn from the live event and kept when a running turn is replayed (fails a chat that drops it on re-attach)", () => {
		const b = createEventBus(CONVERSATION_ID);
		const conversation = useConversation(b.options);
		b.receive({
			type: "data_result",
			content: wrap(5),
			callId: "call-1",
			timestampMs: 9,
		});
		expect(conversation.messages.value).toMatchObject([
			{
				role: "data_result",
				content: wrap(5),
				callId: "call-1",
				timestampMs: 9,
			},
		]);
		b.receive({
			type: "conversation_snapshot",
			messages: [
				{ role: "user", content: "Total?", timestampMs: 1 },
				{ role: "data_result", content: wrap(5), timestampMs: 9 },
			],
		});
		b.receive({ type: "run_resumed" });
		expect(
			conversation.messages.value.filter((m) => m.role === "data_result"),
		).toHaveLength(1);
	});

	it("is its own item and ends the tool cluster before it (fails a stream that folds it into the cluster)", () => {
		const items = buildRenderItems([
			{
				id: "t1",
				role: "tool",
				callId: "c1",
				toolName: "data_compute",
				item: { type: "tool", name: "data_compute", args: {} },
				status: "success",
				timestampMs: 1,
			},
			{ id: "d", role: "data_result", content: wrap(5), timestampMs: 2 },
			{
				id: "t2",
				role: "tool",
				callId: "c2",
				toolName: "data_compute",
				item: { type: "tool", name: "data_compute", args: {} },
				status: "success",
				timestampMs: 3,
			},
		]);
		expect(items.map((item) => item.kind)).toEqual(["tools", "data", "tools"]);
	});
});

describe("the data result card", () => {
	it("labels the value as the user's alone and draws a table inside a scrolling box (fails a card without the label or the scroll box)", () => {
		const wrapper = mount(DataResultCard, {
			props: { content: wrap([{ a: 1 }, { a: 2 }], { warning: "Partial." }) },
			global: { stubs: PANEL_STUBS },
		});
		expect(wrapper.text()).toContain("dms_assistant.panel.data_result.title");
		expect(wrapper.text()).toContain("dms_assistant.panel.data_result.hint");
		expect(wrapper.findAll("tbody tr")).toHaveLength(2);
		expect(wrapper.find(".cb-data__scroll").exists()).toBe(true);
		expect(wrapper.text()).toContain("Partial.");
	});

	it("is drawn by the message list for a stored value (fails a message list that has no branch for the data item)", () => {
		const wrapper = mount(MessageList, {
			props: {
				messages: [
					{ id: "d", role: "data_result", content: wrap(42), timestampMs: 2 },
				],
				changeSets: {},
				busyChangeSetIds: new Set<string>(),
				requests: [],
				isRunning: false,
				progress: null,
				nowMs: 0,
				isStalled: false,
				stalledForMs: 0,
			},
			global: { stubs: PANEL_STUBS },
		});
		expect(wrapper.find("[data-role='data-result']").text()).toContain("42");
	});
});
