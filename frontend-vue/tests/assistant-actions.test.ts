/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { shallowRef } from "vue";
import type { ConnectController } from "../app/onboarding/controller";
import { publicAssistantActions } from "../app/runtime/assistant-actions";
import type { AssistantSession } from "../app/runtime/assistant-session";
import {
	CLAUDE_LOGIN,
	createOnboardingHarness,
	onboardingState,
} from "./support/onboarding";
import {
	createHarness,
	openPanel,
	sentOfType,
	unmountPanel,
} from "./support/panel-harness";

afterEach(() => {
	unmountPanel();
});

const PROMPT =
	"Use dms-external-database on connection roaster, module builder-db-roaster-tables.";

describe("the assistant actions another module's layer injects", () => {
	it("start a new conversation with the composer prefilled and nothing sent", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		const actions = publicAssistantActions(
			shallowRef(harness.session),
			shallowRef(null),
		);
		actions.startConversation(PROMPT);
		await flushPromises();
		expect(panel.find<HTMLTextAreaElement>("textarea").element.value).toBe(
			PROMPT,
		);
		expect(sentOfType(harness, "user_message")).toEqual([]);
		expect(sentOfType(harness, "set_conversation_mode")).toEqual([]);
	});

	it("set the new conversation to plan mode before prefilling it, when asked", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		const actions = publicAssistantActions(
			shallowRef(harness.session),
			shallowRef(null),
		);
		actions.startConversation(PROMPT, { mode: "plan" });
		await flushPromises();
		const started = sentOfType(harness, "hello").at(-1)?.conversationId;
		expect(sentOfType(harness, "set_conversation_mode")).toEqual([
			expect.objectContaining({ conversationId: started, mode: "plan" }),
		]);
		expect(panel.find<HTMLTextAreaElement>("textarea").element.value).toBe(
			PROMPT,
		);
	});

	it("set plan mode once the stream is up, when the panel opens before it", async () => {
		const harness = createHarness();
		await openPanel(harness);
		harness.setChannelStatus("disconnected");
		publicAssistantActions(
			shallowRef(harness.session),
			shallowRef(null),
		).startConversation(PROMPT, { mode: "plan" });
		await flushPromises();
		expect(sentOfType(harness, "set_conversation_mode")).toEqual([]);
		harness.setChannelStatus("connected");
		await flushPromises();
		expect(sentOfType(harness, "set_conversation_mode")).toEqual([
			expect.objectContaining({ mode: "plan" }),
		]);
	});

	it("send the prompt as the first message, in plan mode, when asked to", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		publicAssistantActions(
			shallowRef(harness.session),
			shallowRef(null),
		).startConversation(PROMPT, { mode: "plan", send: true });
		await flushPromises();
		const started = sentOfType(harness, "hello").at(-1)?.conversationId;
		expect(sentOfType(harness, "set_conversation_mode")).toEqual([
			expect.objectContaining({ conversationId: started, mode: "plan" }),
		]);
		expect(sentOfType(harness, "user_message")).toEqual([
			expect.objectContaining({ content: PROMPT }),
		]);
		expect(panel.find<HTMLTextAreaElement>("textarea").element.value).toBe("");
	});

	it("send the prompt once the stream is up, when the panel opens before it", async () => {
		const harness = createHarness();
		await openPanel(harness);
		harness.setChannelStatus("disconnected");
		publicAssistantActions(
			shallowRef(harness.session),
			shallowRef(null),
		).startConversation(PROMPT, { send: true });
		await flushPromises();
		expect(sentOfType(harness, "user_message")).toEqual([]);
		harness.setChannelStatus("connected");
		await flushPromises();
		expect(sentOfType(harness, "user_message")).toEqual([
			expect.objectContaining({ content: PROMPT }),
		]);
	});

	it("start the conversation with the session, in a page drawn with a working sign-in before the assistant runs (fails when the request typed meanwhile is lost)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		const session = shallowRef<AssistantSession | null>(null);
		const { controller } = createOnboardingHarness({
			served: onboardingState({ claude: CLAUDE_LOGIN }),
		});
		const actions = publicAssistantActions(session, shallowRef(controller));
		expect(actions.isAvailable).toBe(true);
		actions.startConversation(PROMPT);
		session.value = harness.session;
		await flushPromises();
		expect(panel.find<HTMLTextAreaElement>("textarea").element.value).toBe(
			PROMPT,
		);
	});

	it("drop a conversation asked for before the assistant when it does not start (fails when the request opens in the next user's session)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		const session = shallowRef<AssistantSession | null>(null);
		const { controller } = createOnboardingHarness({
			served: onboardingState({ claude: CLAUDE_LOGIN }),
		});
		const connect = shallowRef<ConnectController | null>(controller);
		publicAssistantActions(session, connect).startConversation(PROMPT);
		connect.value = null;
		await flushPromises();
		session.value = harness.session;
		await flushPromises();
		expect(panel.find<HTMLTextAreaElement>("textarea").element.value).toBe("");
	});

	it("are unavailable without a session, and starting then does nothing", () => {
		const actions = publicAssistantActions(shallowRef(null), shallowRef(null));
		expect(actions.isAvailable).toBe(false);
		expect(() => actions.startConversation(PROMPT)).not.toThrow();
	});
});
