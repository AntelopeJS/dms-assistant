/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import type { AssistantAccess } from "../app/chat/utils/access";
import { createChatTransport } from "../app/runtime/chat-transport";
import { installDashboardRefresh } from "../app/runtime/dashboard-actions";
import {
	CONVERSATION_ID,
	createHarness,
	openPanel,
	unmountPanel,
} from "./support/panel-harness";

const ACCESS: AssistantAccess = {
	read: "data",
	act: false,
	subscription: "server",
	linked: true,
	configured: true,
	production: true,
	isOwner: false,
};

beforeEach(() => {
	localStorage.setItem("dms-assistant-conversation-id", CONVERSATION_ID);
});

afterEach(() => {
	unmountPanel();
	localStorage.clear();
});

describe("Analyst's empty chat", () => {
	it("says Analyst changes nothing until the sidecar says the DMS serves the user its actions, then that it proposes changes the user confirms (fails a chat that keeps saying it changes nothing)", async () => {
		const harness = createHarness(["analyst"]);
		const panel = await openPanel(harness);
		const text = () => panel.find(".cb-empty p").text();
		expect(text()).toContain("change nothing");
		harness.hub.deliver({ type: "analyst_actions", canAct: true });
		await nextTick();
		expect(text()).toContain("can propose changes");
		expect(text()).toContain("once you confirm it");
		harness.hub.deliver({ type: "analyst_actions", canAct: false });
		await nextTick();
		expect(text()).toContain("change nothing");
	});

	it("says Analyst proposes changes before any turn once the user's access both reads data and acts (fails a chat that waits for the sidecar to say so, or that reads act alone)", async () => {
		const harness = createHarness(["analyst"]);
		const panel = await openPanel(harness);
		const text = () => panel.find(".cb-empty p").text();
		harness.access.value = { ...ACCESS, read: false, act: true };
		await nextTick();
		expect(text()).toContain("change nothing");
		harness.access.value = { ...ACCESS, read: "data", act: true };
		await nextTick();
		expect(text()).toContain("can propose changes");
	});

	it("follows whichever of the access and the sidecar spoke last (fails a chat where one always outranks the other)", async () => {
		const harness = createHarness(["analyst"]);
		const panel = await openPanel(harness);
		const text = () => panel.find(".cb-empty p").text();
		harness.hub.deliver({ type: "analyst_actions", canAct: true });
		harness.access.value = { ...ACCESS, read: "data", act: false };
		await nextTick();
		expect(text()).toContain("change nothing");
		harness.access.value = { ...ACCESS, read: "data", act: false };
		harness.hub.deliver({ type: "analyst_actions", canAct: true });
		await nextTick();
		expect(text()).toContain("can propose changes");
	});
});

describe("the dashboard after a confirmed action", () => {
	function refreshOn(currentPath: string) {
		const hub = createChatTransport({
			send: () => true,
			reconnect: () => undefined,
			getStatus: () => "connected",
		});
		const refreshPage = vi.fn(async () => undefined);
		const stop = installDashboardRefresh({
			chat: hub.transport,
			currentPath: () => currentPath,
			refreshPage,
		});
		hub.deliver({
			type: "dashboard_data_changed",
			conversationId: CONVERSATION_ID,
			page: "/sales",
			table: "content",
		});
		hub.deliver({ type: "run_done", conversationId: CONVERSATION_ID });
		stop();
		return refreshPage;
	}

	it("reads the shown page's data again once an action changed its table (fails a dashboard that leaves a table without realtime showing the old rows)", () => {
		expect(refreshOn("/sales")).toHaveBeenCalledTimes(1);
	});

	it("leaves another page alone: it reads its data when it opens", () => {
		expect(refreshOn("/customers")).not.toHaveBeenCalled();
	});
});
