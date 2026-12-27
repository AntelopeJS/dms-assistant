/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nextTick } from "vue";
import {
	CONVERSATION_ID,
	createHarness,
	deliver,
	openPanel,
	sendMessage,
	sentOfType,
	unmountPanel,
} from "./support/panel-harness";

const STORAGE_KEY = "dms-assistant-conversation-id";
const DELETED_NOTICE =
	"This conversation was deleted. Start a new conversation.";

const FOREIGN_NOTICE = "This conversation belongs to someone else.";

beforeEach(() => {
	localStorage.setItem(STORAGE_KEY, CONVERSATION_ID);
});

afterEach(() => {
	unmountPanel();
	localStorage.clear();
});

describe("a chat panel whose conversation is closed", () => {
	it("starts a new conversation and says why (fails a panel that stays on the closed one)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, {
			type: "conversation_closed",
			conversationId: CONVERSATION_ID,
			message: DELETED_NOTICE,
		});
		await nextTick();
		const current = localStorage.getItem(STORAGE_KEY);
		expect(current).not.toBe(CONVERSATION_ID);
		expect(current).not.toBe("");
		expect(panel.text()).toContain(DELETED_NOTICE);
	});

	it("leaves a conversation that belongs to someone else and keeps the message (fails a panel whose every message is refused until New conversation)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "Add a page");
		deliver(harness, {
			type: "run_error",
			error: FOREIGN_NOTICE,
			code: "conversation_refused",
		});
		await flushPromises();
		expect(localStorage.getItem(STORAGE_KEY)).not.toBe(CONVERSATION_ID);
		expect(panel.text()).toContain(FOREIGN_NOTICE);
		const box = panel.find<HTMLTextAreaElement>("form.composer textarea");
		expect(box.element.value).toBe("Add a page");
		await panel.find("form.composer").trigger("submit");
		expect(sentOfType(harness, "user_message").at(-1)).toMatchObject({
			content: "Add a page",
			conversationId: localStorage.getItem(STORAGE_KEY),
		});
	});

	it("ignores a notice about another conversation (fails a panel that leaves on any closed id)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, {
			type: "conversation_closed",
			conversationId: "conv-elsewhere",
			message: DELETED_NOTICE,
		});
		await nextTick();
		expect(localStorage.getItem(STORAGE_KEY)).toBe(CONVERSATION_ID);
		expect(panel.text()).not.toContain(DELETED_NOTICE);
	});
});
