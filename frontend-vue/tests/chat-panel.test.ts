/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import ChatPanel from "../app/components/ChatPanel.vue";
import {
	CONVERSATION_ID,
	createHarness,
	deliver,
	openPanel,
	sendMessage,
	sentOfType,
	unmountPanel,
	providedSession,
} from "./support/panel-harness";
import { PANEL_STUBS } from "./support/stubs";

const STALL_AFTER_MS = 20_000;

/** What the chat says on each connection: its conversation, and the list with it. */
const OPENING_HELLO = {
	type: "hello",
	role: "chat",
	conversationId: CONVERSATION_ID,
	list: true,
};

beforeEach(() => {
	localStorage.setItem("dms-assistant-conversation-id", CONVERSATION_ID);
});

afterEach(() => {
	unmountPanel();
	localStorage.clear();
	vi.useRealTimers();
});

describe("the chat as a component of the dashboard", () => {
	it("renders in the dashboard document itself: no iframe, no second document", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		expect(document.querySelector("iframe")).toBeNull();
		expect(
			panel.find("[data-dms-side-panel] .dms-assistant-panel").exists(),
		).toBe(true);
		expect(panel.find(".chat-view").exists()).toBe(true);
		expect(Reflect.has(globalThis, "dmsAssistantChatTransport")).toBe(false);
	});

	it("says hello with its conversation on the shared stream when it opens", async () => {
		const harness = createHarness();
		await openPanel(harness);
		expect(sentOfType(harness, "hello")).toEqual([OPENING_HELLO]);
	});

	it("picks its conversation up again when the panel reopens, without announcing that it left", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "build me a page");
		harness.session.panel.close();
		await nextTick();
		expect(panel.find(".chat-view").exists()).toBe(false);
		expect(sentOfType(harness, "leave_conversation")).toEqual([]);
		harness.session.panel.toggle();
		await flushPromises();
		expect(sentOfType(harness, "hello")).toEqual([
			OPENING_HELLO,
			OPENING_HELLO,
		]);
		deliver(harness, {
			type: "conversation_snapshot",
			messages: [{ role: "user", content: "build me a page", timestampMs: 1 }],
		});
		await nextTick();
		expect(panel.text()).toContain("build me a page");
	});

	it("opens the settings page through the dashboard router, not the sidecar", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		const settings = panel
			.findAll(".u-dropdown-item")
			.find((item) => item.text() === "Settings");
		await settings?.trigger("click");
		expect(harness.navigate).toHaveBeenCalledExactlyOnceWith(
			"/modules/ai/settings",
		);
		expect(sentOfType(harness, "request_host_navigate")).toEqual([]);
	});

	it("asks for the conversation list again once a stream that was down connects", async () => {
		const harness = createHarness();
		harness.setChannelStatus("connecting");
		await openPanel(harness);
		expect(harness.sent).toEqual([]);
		harness.setChannelStatus("connected");
		harness.hub.announceReady();
		await nextTick();
		expect(harness.sent).toEqual([OPENING_HELLO]);
	});

	it("closes from its rail, and stays open on a click elsewhere: docked, it is part of the page", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		document.body.dispatchEvent(
			new PointerEvent("pointerdown", { bubbles: true, composed: true }),
		);
		expect(harness.session.panel.isOpen.value).toBe(true);
		await panel.find(".dms-assistant-drawer-rail button").trigger("click");
		expect(harness.session.panel.isOpen.value).toBe(false);
	});

	it("draws no close button and no assistant tile in the header: the rail is the only way to close it", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		const header = panel.find(".chat-view-header");
		expect(header.exists()).toBe(true);
		expect(header.find(".ai-tile").exists()).toBe(false);
		expect(header.find('button[aria-label="Close"]').exists()).toBe(false);
		expect(panel.findAll('button[aria-label="Close"]')).toHaveLength(0);
	});

	it("shows the first connection while the session is not there yet", async () => {
		const panel = mount(ChatPanel, {
			global: { provide: providedSession(null), stubs: PANEL_STUBS },
		});
		await nextTick();
		expect(panel.find(".dms-assistant-panel-status").text()).toContain(
			"Connecting the assistant",
		);
		expect(panel.find(".chat-view").exists()).toBe(false);
		panel.unmount();
	});

	it("keeps the transcript under a banner while the sidecar revives, and offers a restart once it gave up", async () => {
		const harness = createHarness();
		harness.lastError.value = "EADDRINUSE: port 5010 is already in use";
		const panel = await openPanel(harness);
		harness.sidecarStatus.value = "reviving";
		await nextTick();
		expect(panel.find(".dms-assistant-panel-status").exists()).toBe(false);
		expect(panel.find(".connection-banner").text()).toContain("restarting");
		harness.sidecarStatus.value = "unavailable";
		await nextTick();
		const screen = panel.find(".dms-assistant-panel-status");
		expect(screen.text()).toContain("The assistant isn't running");
		expect(screen.text()).toContain("EADDRINUSE");
		const restart = screen
			.findAll("button")
			.find((button) => button.text() === "Restart assistant");
		await restart?.trigger("click");
		expect(harness.restart).toHaveBeenCalledOnce();
		expect(screen.find('button[aria-label="Close"]').exists()).toBe(false);
		await panel.find(".dms-assistant-drawer-rail button").trigger("click");
		expect(harness.session.panel.isOpen.value).toBe(false);
		harness.sidecarStatus.value = "connected";
		await nextTick();
		expect(panel.find(".dms-assistant-panel-status").exists()).toBe(false);
	});
});

describe("what the chat sends to show its conversation and the list", () => {
	it("sends one message when it opens, when the stream comes back and when the panel reopens (fails a chat that asks for the list in a message of its own)", async () => {
		const harness = createHarness();
		await openPanel(harness);
		expect(harness.sent.splice(0)).toEqual([OPENING_HELLO]);
		harness.setChannelStatus("reconnecting");
		await nextTick();
		harness.setChannelStatus("connected");
		harness.hub.announceReady();
		await flushPromises();
		expect(harness.sent.splice(0)).toEqual([OPENING_HELLO]);
		harness.session.panel.close();
		await nextTick();
		harness.session.panel.open();
		await flushPromises();
		expect(harness.sent).toEqual([OPENING_HELLO]);
	});

	it("asks for no list when it switches conversation or starts one (fails a hello that always asks for the list)", async () => {
		const harness = createHarness();
		await openPanel(harness);
		harness.sent.length = 0;
		harness.session.openConversation("c-42");
		await flushPromises();
		harness.session.startConversation();
		await flushPromises();
		expect(harness.sent.map((msg) => msg.type)).toEqual(["hello", "hello"]);
		expect(harness.sent.filter((msg) => "list" in msg)).toEqual([]);
	});
});

describe("the model's markup in the dashboard document", () => {
	it("renders the answer as markup, with nothing the model wrote running in the dashboard", async () => {
		vi.useFakeTimers();
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "go");
		deliver(harness, {
			type: "assistant_message_chunk",
			text: '**Done** <img src=x onerror="window.pwned=1"> [x](javascript:alert(1))',
		});
		await vi.advanceTimersByTimeAsync(100);
		deliver(harness, { type: "run_done" });
		await nextTick();
		const answer = panel.find(".chat-markdown");
		expect(answer.find("strong").text()).toBe("Done");
		expect(answer.find("img").exists()).toBe(false);
		expect(answer.find("a").exists()).toBe(false);
		expect(Reflect.has(globalThis, "pwned")).toBe(false);
	});
});

describe("a running turn shows what it is doing, and never spins forever", () => {
	it("shows the activity the sidecar reports, with the elapsed time", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "reproduce this page");
		deliver(harness, {
			type: "run_progress",
			activity: "writing",
			item: {
				type: "file_change",
				changes: [{ path: "a.ts", edit: { type: "write", content: "" } }],
			},
			elapsedMs: 72_000,
			idleMs: 0,
		});
		await nextTick();
		expect(panel.find(".thinking").text()).toContain("Preparing · Write file…");
		expect(panel.find(".thinking-clock").text()).toBe("1:12");
	});

	it("says so after 20 s without news about the turn, and reconnects or stops from there", async () => {
		vi.useFakeTimers();
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "reproduce this page");
		await vi.advanceTimersByTimeAsync(STALL_AFTER_MS + 1_000);
		const notice = panel.find(".run-stalled");
		expect(notice.text()).toContain("No news from the assistant for 0:2");
		const [reconnect, stop] = notice.findAll("button");
		await reconnect?.trigger("click");
		expect(harness.reconnects).toBe(1);
		await stop?.trigger("click");
		expect(sentOfType(harness, "interrupt_turn")).toHaveLength(1);
	});

	it("stays quiet while the sidecar keeps reporting a long step", async () => {
		vi.useFakeTimers();
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "reproduce this page");
		for (let beat = 0; beat < 8; beat += 1) {
			await vi.advanceTimersByTimeAsync(5_000);
			deliver(harness, {
				type: "run_progress",
				activity: "tool",
				item: {
					type: "file_change",
					changes: [{ path: "a.ts", edit: { type: "write", content: "" } }],
				},
				elapsedMs: (beat + 1) * 5_000,
				idleMs: 0,
			});
		}
		await nextTick();
		expect(panel.find(".run-stalled").exists()).toBe(false);
		expect(panel.find(".thinking").exists()).toBe(true);
	});

	it("shows a run error with Retry turn, which asks the sidecar to run it again", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "reproduce this page");
		deliver(harness, { type: "run_error", error: "API Error: 529 overloaded" });
		await nextTick();
		const error = panel.find(".message-bubble-error");
		expect(error.text()).toContain("API Error: 529 overloaded");
		const retry = error
			.findAll("button")
			.find((button) => button.text() === "Retry turn");
		await retry?.trigger("click");
		expect(sentOfType(harness, "retry_turn")).toHaveLength(1);
	});

	it("offers no Retry for a run error that sending again cannot fix", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await sendMessage(panel, "reproduce this page");
		deliver(harness, {
			type: "run_error",
			error: "Prompt is too long",
			isRetryable: false,
		});
		await nextTick();
		const error = panel.find(".message-bubble-error");
		expect(error.text()).toContain("Prompt is too long");
		expect(error.text()).not.toContain("Retry turn");
	});

	it("says a message was not sent when the stream dropped as it left", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await panel.find("textarea").setValue("reproduce this page");
		harness.setChannelStatus("reconnecting");
		await panel.find("form.composer").trigger("submit");
		expect(panel.find(".message-bubble-error").text()).toContain(
			"Your message was not sent",
		);
		expect(sentOfType(harness, "user_message")).toEqual([]);
	});

	it("shows the error a run left in the stored transcript after a reload", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, {
			type: "conversation_snapshot",
			messages: [
				{ role: "user", content: "go", timestampMs: 1 },
				{ role: "error", content: "The run was stopped.", timestampMs: 2 },
			],
		});
		await nextTick();
		expect(panel.find(".message-bubble-error").text()).toContain(
			"The run was stopped.",
		);
	});
});

describe("the shared stream going away and coming back", () => {
	it("says reconnecting and holds the input, then says hello again and picks the transcript up, as after a dms-assistant hot reload", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		harness.setChannelStatus("reconnecting");
		await nextTick();
		expect(panel.find(".connection-banner").text()).toContain(
			"Connection lost",
		);
		expect(panel.find("textarea").attributes("disabled")).toBeDefined();
		harness.setChannelStatus("connected");
		harness.hub.announceReady();
		deliver(harness, {
			type: "conversation_snapshot",
			messages: [
				{ role: "user", content: "before the reload", timestampMs: 1 },
			],
		});
		deliver(harness, { type: "run_resumed" });
		await nextTick();
		expect(sentOfType(harness, "hello")).toHaveLength(2);
		expect(panel.find(".connection-banner").exists()).toBe(false);
		expect(panel.find("textarea").attributes("disabled")).toBeUndefined();
		expect(panel.text()).toContain("before the reload");
		expect(panel.find(".thinking").exists()).toBe(true);
	});

	it("names the transcript it holds, and adds the messages that follow it (fails when a return asks for the whole chat, or when the held part is lost)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		const shown = () => panel.findAll(".cb-user").map((row) => row.text());
		deliver(harness, {
			type: "conversation_snapshot",
			messages: [{ role: "user", content: "first", timestampMs: 1 }],
			digest: "one",
		});
		harness.hub.announceReady();
		expect(sentOfType(harness, "hello").at(-1)).toMatchObject({
			holds: { count: 1, digest: "one" },
		});
		deliver(harness, {
			type: "conversation_snapshot",
			messages: [{ role: "user", content: "second", timestampMs: 2 }],
			digest: "two",
			after: 1,
		});
		await nextTick();
		expect(shown()).toEqual([
			expect.stringContaining("first"),
			expect.stringContaining("second"),
		]);
		harness.hub.announceReady();
		expect(sentOfType(harness, "hello").at(-1)).toMatchObject({
			holds: { count: 2, digest: "two" },
		});
	});

	it("adds what follows the same held part twice, when two hellos left before the first reply (fails when the second reply is dropped or repeats a message)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		const message = (content: string) => ({
			role: "user",
			content,
			timestampMs: 1,
		});
		deliver(harness, {
			type: "conversation_snapshot",
			messages: [message("first")],
			digest: "one",
		});
		harness.hub.announceReady();
		harness.hub.announceReady();
		for (const [digest, contents] of [
			["two", ["second"]],
			["three", ["second", "third"]],
		] as const) {
			deliver(harness, {
				type: "conversation_snapshot",
				messages: contents.map(message),
				digest,
				after: 1,
			});
		}
		await nextTick();
		expect(panel.findAll(".cb-user").map((row) => row.text())).toEqual([
			expect.stringContaining("first"),
			expect.stringContaining("second"),
			expect.stringContaining("third"),
		]);
	});

	it("leaves the chat as it is when a snapshot follows one it does not hold (fails when the first messages go missing)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, {
			type: "conversation_snapshot",
			messages: [{ role: "user", content: "first", timestampMs: 1 }],
			digest: "one",
		});
		deliver(harness, {
			type: "conversation_snapshot",
			messages: [{ role: "user", content: "third", timestampMs: 3 }],
			digest: "three",
			after: 2,
		});
		await nextTick();
		expect(panel.text()).toContain("first");
		expect(panel.text()).not.toContain("third");
	});
});

describe("the rail on the drawer's left edge", () => {
	it("closes the panel when clicked (fails when the column only draws the rail and does not close the drawer)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await panel.get(".dms-assistant-drawer-rail button").trigger("click");
		expect(harness.session.panel.isOpen.value).toBe(false);
	});

	it("is not a side rail for the DMS to measure (fails when the column carries data-dms-side-rail or the fold class, which the DMS would take for the window's rail)", async () => {
		const panel = await openPanel(createHarness());
		const column = panel.get(".dms-assistant-drawer-rail");
		expect(column.attributes("data-dms-side-rail")).toBeUndefined();
		expect(column.classes()).not.toContain("dms-assistant-fold");
		expect(panel.findAll("[data-dms-side-rail], .dms-assistant-fold")).toEqual(
			[],
		);
	});

	it("is the panel's first child and shows the session's launcher state (fails when the column follows the chat or ignores the state)", async () => {
		const harness = createHarness();
		harness.launcherState.value = "working";
		const panel = await openPanel(harness);
		expect(panel.get(".dms-assistant-panel").element.firstElementChild).toBe(
			panel.get(".dms-assistant-drawer-rail").element,
		);
		const button = panel.get(".dms-assistant-drawer-rail button");
		expect(button.attributes("data-state")).toBe("working");
		expect(button.attributes("aria-expanded")).toBe("true");
		harness.launcherState.value = "question";
		await nextTick();
		expect(button.attributes("data-state")).toBe("question");
	});

	it("is drawn from the first paint, before the session arrives, and a click without a session does nothing (fails when the column waits for the session or throws without it)", async () => {
		const panel = mount(ChatPanel, {
			global: { provide: providedSession(null), stubs: PANEL_STUBS },
		});
		await nextTick();
		expect(panel.find(".dms-assistant-drawer-rail").exists()).toBe(true);
		const button = panel.get(".dms-assistant-drawer-rail button");
		expect(button.attributes("data-state")).toBe("connected");
		await expect(button.trigger("click")).resolves.toBeUndefined();
		panel.unmount();
	});
});
