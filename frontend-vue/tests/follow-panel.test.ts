/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { computed, ref } from "vue";
import { followPanel } from "../app/runtime/assistant-channel";
import { createChannelClient } from "../app/runtime/channel-client";
import { CHANNEL_IDLE_STOP_MS } from "../app/runtime/constants";
import { createStreamHolds } from "../app/runtime/stream-holds";

interface OpenedStream {
	signal: AbortSignal;
}

function followOpenPanel() {
	const isOpen = ref(true);
	const opened: OpenedStream[] = [];
	const client = createChannelClient({
		post: async () => undefined,
		openStream: (_path, signal) => {
			opened.push({ signal });
			return new Promise<Response>(() => undefined);
		},
	});
	const stop = followPanel(
		{
			panel: { isOpen, open: vi.fn(), close: vi.fn(), toggle: vi.fn() },
			activity: { isBusy: computed(() => false) },
			holds: createStreamHolds(),
		},
		client,
	);
	return { opened, stop, isOpen };
}

function pageEvent(type: "pagehide" | "pageshow", persisted: boolean): void {
	window.dispatchEvent(Object.assign(new Event(type), { persisted }));
}

afterEach(() => {
	vi.useRealTimers();
});

describe("the stream of an open panel, as the page goes away", () => {
	it("aborts the open stream at once on pagehide, since the old page's fetch would keep the next navigation's request waiting", () => {
		const { opened, stop } = followOpenPanel();
		expect(opened).toHaveLength(1);
		expect(opened[0]?.signal.aborted).toBe(false);
		pageEvent("pagehide", false);
		expect(opened[0]?.signal.aborted).toBe(true);
		stop();
	});

	it("opens no stream again after pagehide, since a navigation is leaving", () => {
		vi.useFakeTimers();
		const { opened, stop } = followOpenPanel();
		pageEvent("pagehide", false);
		vi.advanceTimersByTime(CHANNEL_IDLE_STOP_MS * 10);
		expect(opened).toHaveLength(1);
		stop();
	});

	it("opens a new stream when a page restored from the back-forward cache is shown", () => {
		const { opened, stop } = followOpenPanel();
		pageEvent("pagehide", true);
		pageEvent("pageshow", true);
		expect(opened).toHaveLength(2);
		expect(opened[1]?.signal.aborted).toBe(false);
		stop();
	});

	it("stops listening to the page's lifecycle once the panel is no longer followed", () => {
		const { opened, stop } = followOpenPanel();
		stop();
		pageEvent("pagehide", false);
		pageEvent("pageshow", true);
		expect(opened).toHaveLength(1);
	});
});
