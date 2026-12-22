/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h, shallowRef } from "vue";
import PromptLauncher from "../app/components/PromptLauncher.vue";
import {
	ASSISTANT_SESSION_KEY,
	type AssistantSession,
} from "../app/runtime/assistant-session";
import views from "../i18n/locales/dms-assistant-views-en-GB.json";
import { hostRoute, replacedRoutes } from "./support/dms-frontend-module";
import { createTestI18n } from "./support/i18n";

const UAlert = defineComponent({
	name: "UAlert",
	props: { title: { type: String, default: "" } },
	setup: (props) => () => h("div", { role: "alert" }, props.title),
});

type LauncherSession = Pick<
	AssistantSession,
	"openConversation" | "startSavedPrompt" | "api"
>;

/** What `/ai/prompts` answers the launcher. */
interface PromptList {
	results: Array<{ _id: string; text: string }>;
}

function fakeSession(get: () => Promise<PromptList>): LauncherSession {
	return {
		openConversation: vi.fn(),
		startSavedPrompt: vi.fn(),
		api: { get: vi.fn().mockImplementation(get), post: vi.fn() },
	};
}

function mountLauncher(session: LauncherSession | null) {
	const provided = shallowRef<LauncherSession | null>(session);
	const launcher = mount(PromptLauncher, {
		global: {
			provide: { [ASSISTANT_SESSION_KEY]: provided },
			stubs: { UAlert },
		},
	});
	return { launcher, provided };
}

beforeEach(() => {
	hostRoute.path = "/assistant/prompts";
	hostRoute.query = {};
	replacedRoutes.length = 0;
	vi.stubGlobal("useI18n", () => createTestI18n(views));
});

afterEach(() => vi.unstubAllGlobals());

describe("the Prompts page's hand-over to the chat panel", () => {
	it("waits for the tab's assistant, then runs the prompt the query names and clears the query (fails a launcher that drops a Run made before the assistant answered, or runs it on every reload)", async () => {
		hostRoute.query = { run: "p1", search: "sales" };
		const session = fakeSession(async () => ({
			results: [{ _id: "p1", text: "Sum up the sales" }],
		}));
		const { provided } = mountLauncher(null);
		await flushPromises();
		expect(replacedRoutes).toEqual([]);
		provided.value = session;
		await flushPromises();
		expect(session.startSavedPrompt).toHaveBeenCalledWith(
			{ id: "p1", text: "Sum up the sales" },
			true,
		);
		expect(replacedRoutes).toEqual([
			{ path: "/assistant/prompts", query: { search: "sales" } },
		]);
	});

	it("opens the conversation a notification links to", async () => {
		hostRoute.query = { conversation: "c1" };
		const session = fakeSession(async () => ({ results: [] }));
		mountLauncher(session);
		await flushPromises();
		expect(session.openConversation).toHaveBeenCalledWith("c1");
	});

	it("says a deleted prompt is gone, and that a failed read did not open the chat (fails a launcher that fails silently)", async () => {
		hostRoute.query = { draft: "gone" };
		const { launcher } = mountLauncher(
			fakeSession(async () => ({ results: [] })),
		);
		await flushPromises();
		expect(launcher.find("[role=alert]").text()).toBe(
			views.dms_assistant.views.prompts.launcher.not_found,
		);
		hostRoute.query = { run: "p1" };
		const failing = mountLauncher(
			fakeSession(async () => {
				throw new Error("offline");
			}),
		);
		await flushPromises();
		expect(failing.launcher.find("[role=alert]").text()).toBe(
			views.dms_assistant.views.prompts.launcher.failed,
		);
	});
});
