/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import type { JsonValue } from "../app/chat/types/json";
import {
	buttonWithText,
	CONVERSATION_ID,
	createHarness,
	deliver,
	type Harness,
	openPanel,
	sendMessage,
	sentOfType,
	unmountPanel,
} from "./support/panel-harness";

const PROMPTS = Array.from({ length: 7 }, (_, index) => ({
	_id: `prompt-${index + 1}`,
	name: `Prompt ${index + 1}`,
	text: `Text of prompt ${index + 1}`,
	createdAt: "2026-12-01T00:00:00.000Z",
	updatedAt: "2026-12-01T00:00:00.000Z",
}));

/** A saved prompt as the dashboard answers its save. */
interface SavedAnswer {
	_id: string;
	name: string;
	text: string;
}

/** A dashboard whose `/ai/prompts` answers the member's prompts, and a save as `post` says. */
function withPrompts(
	harness: Harness,
	post?: (body: JsonValue | undefined) => SavedAnswer,
) {
	vi.mocked(harness.api.get).mockImplementation(async (path: string) =>
		path === "/ai/prompts"
			? { results: PROMPTS, total: PROMPTS.length }
			: { conflicts: [] },
	);
	if (post !== undefined)
		vi.mocked(harness.api.post).mockImplementation(async (_path, body) =>
			post(body),
		);
}

async function openWithPrompts(harness: Harness): Promise<VueWrapper> {
	withPrompts(harness);
	const panel = await openPanel(harness);
	await flushPromises();
	return panel;
}

beforeEach(() => {
	localStorage.setItem("dms-assistant-conversation-id", CONVERSATION_ID);
});

afterEach(() => {
	unmountPanel();
	localStorage.clear();
});

describe("saved prompts in the empty chat", () => {
	it("lists the member's first five saved prompts with a link to the Prompts page (fails an empty chat that lists them all, or none)", async () => {
		const harness = createHarness();
		const panel = await openWithPrompts(harness);
		const names = panel.findAll(".cb-prompt__name").map((name) => name.text());
		expect(names).toEqual([
			"Prompt 1",
			"Prompt 2",
			"Prompt 3",
			"Prompt 4",
			"Prompt 5",
		]);
		await buttonWithText(panel.find(".cb-prompts"), "All prompts").trigger(
			"click",
		);
		expect(harness.navigate).toHaveBeenCalledWith("/assistant/prompts");
	});

	it("links every member who chats to the Prompts page, Analyst-only ones too (fails a link kept for the platform owner)", async () => {
		const harness = createHarness(["analyst"]);
		const panel = await openWithPrompts(harness);
		await buttonWithText(panel.find(".cb-prompts"), "All prompts").trigger(
			"click",
		);
		expect(harness.navigate).toHaveBeenCalledWith("/assistant/prompts");
	});

	it("runs a saved prompt in a new Analyst conversation whose first message names it (fails a Run that sends the text without the saved prompt, or in the current conversation)", async () => {
		const harness = createHarness();
		const panel = await openWithPrompts(harness);
		await panel
			.findAll(".cb-prompt")[1]
			.find("button[aria-label='Run Prompt 2']")
			.trigger("click");
		await flushPromises();
		const [turn] = sentOfType(harness, "user_message");
		expect(turn).toMatchObject({
			content: "Text of prompt 2",
			savedPromptId: "prompt-2",
		});
		expect(turn.conversationId).not.toBe(CONVERSATION_ID);
		expect(sentOfType(harness, "set_conversation_mode")).toEqual([
			{
				type: "set_conversation_mode",
				conversationId: turn.conversationId,
				assistant: "analyst",
			},
		]);
	});

	it("puts a saved prompt in the composer as a draft, and names it on the first message only (fails a draft that sends itself, or a follow-up that claims the prompt again)", async () => {
		const harness = createHarness(["analyst"]);
		const panel = await openWithPrompts(harness);
		await panel
			.findAll(".cb-prompt")[0]
			.find("button[aria-label='Use Prompt 1 as draft']")
			.trigger("click");
		await flushPromises();
		expect(sentOfType(harness, "user_message")).toEqual([]);
		const composer = panel.find("textarea");
		expect(composer.element.value).toBe("Text of prompt 1");
		await composer.setValue("Text of prompt 1, for March");
		await panel.find("form.composer").trigger("submit");
		const [first] = sentOfType(harness, "user_message");
		expect(first).toMatchObject({
			content: "Text of prompt 1, for March",
			savedPromptId: "prompt-1",
		});
		deliver(harness, {
			type: "run_done",
			conversationId: first.conversationId,
		});
		await nextTick();
		await sendMessage(panel, "and for April?");
		const follow = sentOfType(harness, "user_message").at(-1);
		expect(follow).toMatchObject({ content: "and for April?" });
		expect(follow).not.toHaveProperty("savedPromptId");
	});

	it("runs a saved prompt the Prompts page hands over through the session (fails a session whose Run never reaches the panel)", async () => {
		const harness = createHarness();
		await openWithPrompts(harness);
		harness.session.startSavedPrompt(
			{ id: "prompt-7", text: "Text of prompt 7" },
			true,
		);
		await flushPromises();
		expect(sentOfType(harness, "user_message")).toMatchObject([
			{ content: "Text of prompt 7", savedPromptId: "prompt-7" },
		]);
	});
});

describe("Save as prompt", () => {
	it("opens the save form on the member's message, prefilled, and saves its name and text (fails a bookmark that saves the wrong text or none)", async () => {
		const harness = createHarness();
		const saved: Array<JsonValue | undefined> = [];
		withPrompts(harness, (body) => {
			saved.push(body);
			return { _id: "new", name: "Weekly sales", text: "Sum up the sales" };
		});
		const panel = await openPanel(harness);
		await sendMessage(panel, "Sum up the sales");
		await panel.find("button[aria-label='Save as prompt']").trigger("click");
		const form = panel.find(".save-prompt");
		const name = form.find("input");
		expect(name.element.value).toBe("Sum up the sales");
		expect(form.find("textarea").element.value).toBe("Sum up the sales");
		await name.setValue("Weekly sales");
		await buttonWithText(panel.find(".u-modal"), "Save prompt").trigger(
			"click",
		);
		await flushPromises();
		expect(saved).toEqual([{ name: "Weekly sales", text: "Sum up the sales" }]);
		expect(panel.find(".save-prompt").exists()).toBe(false);
		expect(panel.text()).toContain("Saved as “Weekly sales”");
	});

	it("names a long message after its first six words (fails a name cut mid-word at 80 characters)", async () => {
		const harness = createHarness();
		withPrompts(harness, () => ({ _id: "new", name: "x", text: "x" }));
		const panel = await openPanel(harness);
		const message =
			"Compare this month's sales with last month's per region and list the three regions that dropped the most";
		await sendMessage(panel, message);
		await panel.find("button[aria-label='Save as prompt']").trigger("click");
		const form = panel.find(".save-prompt");
		expect(form.find("input").element.value).toBe(
			"Compare this month's sales with last",
		);
		expect(form.find("textarea").element.value).toBe(message);
	});

	it("keeps the form open with the server's reason when the save is refused (fails a form that closes on a refusal or shows a generic error)", async () => {
		const harness = createHarness();
		withPrompts(harness, () => {
			throw Object.assign(new Error("409"), {
				data: {
					code: "duplicate_name",
					field: "name",
					message: "$dms_assistant.panel.save_prompt.title",
				},
			});
		});
		const panel = await openPanel(harness);
		await sendMessage(panel, "Sum up the sales");
		await panel.find("button[aria-label='Save as prompt']").trigger("click");
		await buttonWithText(panel.find(".u-modal"), "Save prompt").trigger(
			"click",
		);
		await flushPromises();
		const alert = panel.find(".save-prompt__error");
		expect(alert.text()).toBe("Save as prompt");
		expect(panel.find(".save-prompt").exists()).toBe(true);
	});
});

describe("a conversation a saved prompt started", () => {
	it("names its prompt in the history and the header, scheduled or run by the member (fails a history that cannot tell a scheduled run from a chat)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		document.dispatchEvent(
			new KeyboardEvent("keydown", { key: "j", metaKey: true }),
		);
		deliver(harness, {
			type: "conversation_list",
			conversations: [
				{
					id: CONVERSATION_ID,
					title: "Weekly sales",
					createdAtMs: 1,
					updatedAtMs: 2,
					messageCount: 2,
					origin: {
						kind: "scheduled",
						promptId: "prompt-1",
						promptName: "Weekly sales",
					},
				},
				{
					id: "other",
					title: "A question",
					createdAtMs: 1,
					updatedAtMs: 1,
					messageCount: 1,
					origin: {
						kind: "saved",
						promptId: "prompt-2",
						promptName: "Stock check",
					},
				},
				{
					id: "plain",
					title: "Plain chat",
					createdAtMs: 1,
					updatedAtMs: 1,
					messageCount: 1,
				},
			],
		});
		await nextTick();
		expect(panel.find(".chat-view-header .origin-badge").text()).toBe(
			"ScheduledWeekly sales",
		);
		const badges = panel
			.findAll(".convo .origin-badge")
			.map((badge) => [badge.attributes("data-kind"), badge.text()]);
		expect(badges).toEqual([
			["scheduled", "ScheduledWeekly sales"],
			["saved", "Saved promptStock check"],
		]);
	});
});
