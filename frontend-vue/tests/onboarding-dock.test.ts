/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ref, shallowRef } from "vue";
import type { ChatApi } from "../app/chat/composables/useChangeSetActions";
import { SERVER_EVENT_TYPES } from "../app/chat/constants/protocol";
import { startOnboarding } from "../app/onboarding/install";
import type { AssistantSession } from "../app/runtime/assistant-session";
import { CHANNEL_STATUS_CONNECTED } from "../app/runtime/constants";
import { dmsStateOf, resetDmsState } from "./support/dms-frontend-module";
import { createHarness } from "./support/panel-harness";

const SIGNED_IN_ANSWER = {
	bootId: "boot-1",
	provider: "claude",
	providers: {
		claude: { available: true, label: "Anthropic (Claude)", tier: "native" },
		codex: { available: true, label: "OpenAI (Codex)", tier: "native" },
	},
	logins: {
		claude: { status: "signed-in", source: "saved" },
		codex: { status: "signed-out" },
	},
};

beforeEach(resetDmsState);

afterEach(() => {
	window.localStorage.clear();
});

it("registers no overlay and no widget on the DMS dashboard, whatever state the backend answers (fails a startup that still adds the popup to the overlays and the Assistant chip to the dock)", async () => {
	const base = createHarness();
	const api: ChatApi = {
		get: vi.fn().mockResolvedValue(SIGNED_IN_ANSWER),
		post: vi.fn().mockResolvedValue(undefined),
	};
	const session: AssistantSession = {
		...base.session,
		api,
		chat: {
			...base.hub.transport,
			onReady: () => () => undefined,
			getStatus: () => CHANNEL_STATUS_CONNECTED,
			send: () => {
				base.hub.deliver({
					type: SERVER_EVENT_TYPES.CONVERSATION_LIST,
					conversations: [{ id: "c1", title: "Orders", updatedAtMs: 1 }],
				});
				return true;
			},
		},
		holdStream: () => () => undefined,
	};
	const host = {
		session,
		router: {
			currentRoute: ref({ path: "/", query: {} }),
			replace: async () => undefined,
		},
		provided: shallowRef(null),
		appMounted: Promise.resolve(),
		runWithContext: <T>(callback: () => T) => callback(),
		canConnectDatabase: true,
		userId: () => "owner-1",
	};

	const stop = startOnboarding(host);
	await flushPromises();
	await flushPromises();

	expect(dmsStateOf("dms-app-overlays")?.value ?? []).toEqual([]);
	expect(dmsStateOf("dms-app-widgets")?.value ?? []).toEqual([]);
	stop();
});
