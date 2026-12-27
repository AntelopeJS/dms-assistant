/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { afterEach, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import {
	createHarness,
	deliver,
	openPanel,
	unmountPanel,
} from "./support/panel-harness";

const HOUR_MS = 3_600_000;
const NOON_MS = new Date(2026, 5, 15, 12, 0, 0).getTime();
const LIST = {
	type: "conversation_list",
	conversations: [
		{ id: "c-now", title: "Now", updatedAtMs: NOON_MS },
		{ id: "c-old", title: "Earlier", updatedAtMs: NOON_MS - 3 * HOUR_MS },
	].map((summary) => ({ ...summary, createdAtMs: 1, messageCount: 1 })),
};

afterEach(() => {
	unmountPanel();
	localStorage.clear();
	vi.useRealTimers();
});

it("draws its rows again when the minute turns, not every second (fails when the open history follows the turn's clock, or when its times stop moving)", async () => {
	vi.useFakeTimers();
	vi.setSystemTime(NOON_MS);
	const harness = createHarness();
	const panel = await openPanel(harness);
	document.dispatchEvent(
		new KeyboardEvent("keydown", { key: "j", metaKey: true }),
	);
	deliver(harness, LIST);
	await nextTick();
	const times = () => panel.findAll(".convo__time").map((time) => time.text());
	const [, earlierToday] = times();
	const formatTime = vi.spyOn(Date.prototype, "toLocaleTimeString");
	try {
		await vi.advanceTimersByTimeAsync(59_000);
		expect(formatTime).not.toHaveBeenCalled();
		expect(times()).toEqual(["now", earlierToday]);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(formatTime).toHaveBeenCalledTimes(1);
		expect(times()).toEqual(["1m", earlierToday]);
	} finally {
		formatTime.mockRestore();
	}
});
