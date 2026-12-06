/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { createChatTransport } from "../app/runtime/chat-transport";
import { installDashboardRefresh } from "../app/runtime/dashboard-actions";
import {
	CONVERSATION_ID,
	createHarness,
	openPanel,
	unmountPanel,
} from "./support/panel-harness";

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
