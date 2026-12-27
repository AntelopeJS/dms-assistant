/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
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
import { keydown } from "./support/panel-fixtures";

beforeEach(() => {
	localStorage.setItem("dms-assistant-conversation-id", CONVERSATION_ID);
});

afterEach(() => {
	unmountPanel();
	localStorage.clear();
	vi.useRealTimers();
});

const QUESTIONS = {
	type: "ask_question",
	requestId: "q1",
	questions: [
		{
			question: "Where should the page live?",
			header: "Placement",
			options: [
				{
					label: "Finance › Overdue invoices",
					description: "Next to Invoices",
				},
				{ label: "A tab on Invoices", description: "" },
			],
		},
		{
			question: "Default sort?",
			header: "Sort",
			options: [
				{ label: "Days overdue", description: "" },
				{ label: "Amount", description: "" },
			],
		},
	],
};

/** The settings the sidecar pushes once connected: the composer's menus wait for them. */
const SETTINGS_UPDATE = {
	type: "settings_update",
	settings: {
		provider: "claude",
		defaultModes: { claude: "auto", codex: "normal" },
		thinking: "medium",
		generationMode: "safe",
		allowLocalSkills: false,
	},
	builderAvailable: true,
} as const;

describe("questions, queue and modes", () => {
	it("pages through questions with numbers, Other… and Skip, then keeps the answers", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, QUESTIONS);
		await nextTick();
		const dock = panel.find(".cb-ask");
		expect(dock.text()).toContain("Question 1 of 2 · Placement");
		expect(dock.find(".opt-card.is-selected").text()).toContain("Suggested");
		keydown(dock.element, "3");
		await nextTick();
		await dock.find(".cb-ask__custom").setValue("Under Finance, as a tab");
		await buttonWithText(dock.find(".cb-ask__foot"), "Next").trigger("click");
		expect(dock.text()).toContain("Question 2 of 2 · Sort");
		await buttonWithText(dock, "Skip, you decide").trigger("click");
		expect(sentOfType(harness, "question_response")[0]).toEqual({
			type: "question_response",
			conversationId: CONVERSATION_ID,
			requestId: "q1",
			answers: ["Under Finance, as a tab", ""],
			skipped: [false, true],
		});
		await nextTick();
		const record = panel.find(".cb-answers");
		expect(record.text()).toContain("“Under Finance, as a tab”");
		expect(record.text()).toContain("Skipped: the assistant decides");
	});

	it("leaves the focus on a message being typed when a question arrives (fails a dock that always takes the focus)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		const box = panel.find("form.composer").find("textarea");
		box.element.focus();
		await box.setValue("also rename the");
		deliver(harness, QUESTIONS);
		await nextTick();
		await nextTick();
		expect(document.activeElement).toBe(box.element);
		keydown(box.element, "Enter");
		expect(sentOfType(harness, "question_response")).toEqual([]);
	});

	it("leaves Enter on the focused Skip button to the button (fails a dock that sends the suggested answer)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, {
			...QUESTIONS,
			questions: QUESTIONS.questions.slice(0, 1),
		});
		await nextTick();
		const skip = buttonWithText(panel.find(".cb-ask"), "Skip, you decide");
		keydown(skip.element, "Enter");
		expect(sentOfType(harness, "question_response")).toEqual([]);
		await skip.trigger("click");
		expect(sentOfType(harness, "question_response")[0]).toMatchObject({
			skipped: [true],
		});
	});

	it("leaves Enter and Escape that end an IME composition to the composition (fails a key that answers, saves or stops the turn)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		const composing = (target: Element, key: string) =>
			target.dispatchEvent(
				new KeyboardEvent("keydown", {
					key,
					bubbles: true,
					cancelable: true,
					isComposing: true,
				}),
			);
		deliver(harness, {
			type: "run_progress",
			activity: "thinking",
			elapsedMs: 1,
			idleMs: 1,
		});
		deliver(harness, QUESTIONS);
		deliver(harness, {
			type: "queue_state",
			items: [{ id: "a", content: "Sort by order count" }],
		});
		await nextTick();
		keydown(panel.find(".cb-ask").element, "3");
		await nextTick();
		const other = panel.find(".cb-ask__custom");
		await other.setValue("にほん");
		composing(other.element, "Enter");
		await panel
			.find('button[aria-label="Edit queued message"]')
			.trigger("click");
		const editor = panel.find(".cb-queued__editor");
		await editor.setValue("にほん");
		composing(editor.element, "Enter");
		composing(panel.find("form.composer textarea").element, "Escape");
		expect(panel.find(".cb-ask").text()).toContain("Question 1 of 2");
		expect(sentOfType(harness, "queue_update")).toEqual([]);
		expect(sentOfType(harness, "interrupt_turn")).toEqual([]);
	});
});

describe("a question left unanswered or skipped", () => {
	it("says that a message typed during a question is queued, not taken as its answer (fails a placeholder that invites a reply)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, QUESTIONS);
		await nextTick();
		expect(panel.find("form.composer textarea").attributes("placeholder")).toBe(
			"Answer above, or queue a follow-up…",
		);
	});

	it("answers a skipped question that the user went back to and confirmed with Next (fails a skip that sticks)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, QUESTIONS);
		await nextTick();
		const dock = panel.find(".cb-ask");
		await buttonWithText(dock, "Skip, you decide").trigger("click");
		await dock.findAll(".cb-ask__page")[0].trigger("click");
		await buttonWithText(dock.find(".cb-ask__foot"), "Next").trigger("click");
		await buttonWithText(dock.find(".cb-ask__foot"), "Send answers").trigger(
			"click",
		);
		expect(sentOfType(harness, "question_response")[0]).toMatchObject({
			answers: ["Finance › Overdue invoices", "Days overdue"],
		});
	});

	it("goes back to a page left on an empty Other… instead of sending it (fails a dock that sends an empty answer)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, QUESTIONS);
		await nextTick();
		const dock = panel.find(".cb-ask");
		keydown(dock.element, "3");
		await nextTick();
		await dock.findAll(".cb-ask__page")[1].trigger("click");
		await buttonWithText(dock.find(".cb-ask__foot"), "Send answers").trigger(
			"click",
		);
		expect(sentOfType(harness, "question_response")).toEqual([]);
		expect(dock.text()).toContain("Question 1 of 2");
	});
});

describe("the queue and the modes", () => {
	it("edits, reorders and clears the queue", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, {
			type: "queue_state",
			items: [
				{ id: "a", content: "Sort by order count" },
				{ id: "b", content: "Limit to 3 orders" },
			],
		});
		await nextTick();
		await panel
			.find('button[aria-label="Edit queued message"]')
			.trigger("click");
		await panel.find(".cb-queued__editor").setValue("Sort by revenue");
		await buttonWithText(panel.find(".cb-queue"), "Save").trigger("click");
		keydown(panel.findAll(".cb-queued__handle")[1].element, "ArrowUp");
		await nextTick();
		expect(panel.findAll(".cb-queued__txt").map((item) => item.text())).toEqual(
			["Limit to 3 orders", "Sort by revenue"],
		);
		await buttonWithText(panel.find(".cb-queue"), "Clear").trigger("click");
		expect(
			harness.sent
				.map((msg) => msg.type)
				.filter((type) => String(type).startsWith("queue_")),
		).toEqual(["queue_update", "queue_move", "queue_clear"]);
	});

	it("sends the chosen mode alone, with nothing that approves for the person", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, SETTINGS_UPDATE);
		await nextTick();
		await buttonWithText(panel, "Plan only").trigger("click");
		expect(sentOfType(harness, "set_conversation_mode")).toEqual([
			{
				type: "set_conversation_mode",
				conversationId: CONVERSATION_ID,
				mode: "plan",
			},
		]);
	});

	it("runs a proposed plan in Ask first", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "plan a customer health page");
		deliver(harness, {
			type: "tool_call_start",
			callId: "p1",
			toolName: "ExitPlanMode",
			item: { type: "plan", plan: "1. Create the page\n2. Add a query" },
			args: { plan: "1. Create the page\n2. Add a query" },
		});
		deliver(harness, {
			type: "tool_call_end",
			callId: "p1",
			status: "success",
			result: "",
			outcome: "done",
		});
		deliver(harness, { type: "run_done" });
		await nextTick();
		const plan = panel.find(".cb-plan");
		expect(plan.text()).toContain("Proposed plan · 2 steps");
		await buttonWithText(plan, "Run with Ask first").trigger("click");
		expect(sentOfType(harness, "set_conversation_mode")[0]).toMatchObject({
			mode: "normal",
		});
		expect(sentOfType(harness, "user_message").at(-1)).toMatchObject({
			content: "Go ahead with the plan.",
		});
	});
});
