/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	decisionsOf,
	focusOn,
	holdTheReadingClock,
	pressLikeBrowser,
	readCard,
} from "./support/approval-keys";
import { COMMAND_REQUEST, DIFF_REQUEST } from "./support/panel-fixtures";
import {
	CONVERSATION_ID,
	createHarness,
	deliver,
	openPanel,
	unmountPanel,
} from "./support/panel-harness";

beforeEach(() => {
	localStorage.setItem("dms-assistant-conversation-id", CONVERSATION_ID);
	holdTheReadingClock();
});

afterEach(() => {
	unmountPanel();
	document.body.innerHTML = "";
	localStorage.clear();
	vi.restoreAllMocks();
});

describe("a key pressed before the person could read the request", () => {
	it("allows neither a request that just came up nor the next one after an answer (fails a dock whose ↵ works at once)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		focusOn(panel.find("form.composer textarea").element);
		deliver(harness, DIFF_REQUEST);
		deliver(harness, COMMAND_REQUEST);
		await flushPromises();
		const dock = panel.find(".cb-approve").element;
		pressLikeBrowser(dock, "Enter");
		expect(decisionsOf(harness)).toEqual([]);
		readCard();
		pressLikeBrowser(dock, "Enter");
		await flushPromises();
		pressLikeBrowser(dock, "Enter");
		expect(decisionsOf(harness)).toEqual(["allow_once"]);
		readCard();
		pressLikeBrowser(dock, "Enter");
		expect(decisionsOf(harness)).toEqual(["allow_once", "allow_once"]);
	});

	it("goes to the composer the request took the focus from, when it starts a message (fails a dock whose ↵ at the end of that message allows)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		const composer = focusOn(panel.find("form.composer textarea").element);
		deliver(harness, COMMAND_REQUEST);
		await flushPromises();
		const dock = panel.find(".cb-approve").element;
		expect(document.activeElement).toBe(dock);
		pressLikeBrowser(dock, "y");
		expect(document.activeElement).toBe(composer);
		expect(decisionsOf(harness)).toEqual([]);
	});
});
