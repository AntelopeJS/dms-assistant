import { flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { installAssistantNotifications } from "../app/runtime/assistant-notifications";
import { createChatTransport } from "../app/runtime/chat-transport";

const stops: Array<() => void> = [];

afterEach(() => {
	stops.splice(0).forEach((stop) => stop());
});

/** The notifier over a stream, a closed panel and a backend whose settings answer `settings`. */
function notifier(settings: object = {}) {
	const hub = createChatTransport({
		send: () => true,
		reconnect: () => undefined,
		getStatus: () => "connected",
	});
	const pendingApprovals = ref(0);
	const isPanelOpen = ref(false);
	const toast = vi.fn();
	const reviewApprovals = vi.fn();
	stops.push(
		installAssistantNotifications({
			chat: hub.transport,
			isPanelOpen,
			pendingApprovals,
			t: (key) => key,
			toast,
			readSettings: async () => settings,
			reviewApprovals,
			undoChangeSet: vi.fn(),
			reviewChangeSet: vi.fn(),
		}),
	);
	return {
		emit: hub.deliver,
		pendingApprovals,
		isPanelOpen,
		toast,
		reviewApprovals,
	};
}

describe("assistant notifications of a waiting request", () => {
	it("says nothing when the settings turn them off, though no settings frame reached the tab (fails if only a settings_update frame turns them off)", async () => {
		const tab = notifier({ notifyRequests: false });
		tab.emit({ type: "permission_request", conversationId: "conv-1" });
		tab.pendingApprovals.value = 1;
		await flushPromises();
		expect(tab.toast).not.toHaveBeenCalled();
	});
});
