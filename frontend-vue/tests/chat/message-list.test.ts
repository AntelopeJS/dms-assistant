/** @vitest-environment jsdom */
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import MessageList from "../../app/chat/components/MessageList.vue";
import type {
	AssistantMessage,
	ConversationMessage,
	ToolCallMessage,
} from "../../app/chat/types/conversation";
import { PANEL_STUBS } from "../support/stubs";

const COPY_LABEL = "dms_assistant.panel.copy_answer";
const COPIED_LABEL = "dms_assistant.common.copied";
const originalClipboard = Object.getOwnPropertyDescriptor(
	navigator,
	"clipboard",
);

function mountAnswers() {
	return mount(MessageList, {
		props: {
			messages: [
				{ id: "one", role: "assistant", content: "First", timestampMs: 1 },
				{ id: "two", role: "assistant", content: "Second", timestampMs: 2 },
			],
			changeSets: {},
			busyChangeSetIds: new Set<string>(),
			requests: [],
			isRunning: false,
			progress: null,
			nowMs: 0,
			isStalled: false,
			stalledForMs: 0,
		},
		global: { stubs: PANEL_STUBS },
	});
}

function stubClipboard(writeText: (value: string) => Promise<void>): void {
	Object.defineProperty(navigator, "clipboard", {
		configurable: true,
		value: { writeText },
	});
}

afterEach(() => {
	if (originalClipboard) {
		Object.defineProperty(navigator, "clipboard", originalClipboard);
	} else {
		Reflect.deleteProperty(navigator, "clipboard");
	}
	vi.useRealTimers();
});

describe("copying assistant answers", () => {
	it("shows feedback only on the last copied answer and resets it", async () => {
		vi.useFakeTimers();
		const writeText = vi.fn().mockResolvedValue(undefined);
		stubClipboard(writeText);
		const wrapper = mountAnswers();

		try {
			const [first, second] = wrapper.findAll(".cb-ai__actions button");
			await first.trigger("click");
			await nextTick();
			expect(writeText).toHaveBeenCalledWith("First");
			expect(first.attributes("icon")).toBe("i-ph-check");
			expect(first.text()).toBe(COPIED_LABEL);
			expect(second.attributes("aria-label")).toBe(COPY_LABEL);

			await second.trigger("click");
			await nextTick();
			expect(writeText).toHaveBeenCalledWith("Second");
			expect(first.attributes("aria-label")).toBe(COPY_LABEL);
			expect(second.attributes("aria-label")).toBe(COPIED_LABEL);

			await vi.advanceTimersByTimeAsync(1_600);
			expect(second.attributes("icon")).toBe("i-ph-copy");
			expect(second.attributes("aria-label")).toBe(COPY_LABEL);
		} finally {
			wrapper.unmount();
		}
	});

	it("does not show success after a failed clipboard write", async () => {
		stubClipboard(
			vi.fn().mockRejectedValue(new Error("Clipboard unavailable")),
		);
		const wrapper = mountAnswers();

		try {
			const first = wrapper.get(".cb-ai__actions button");
			await first.trigger("click");
			await flushPromises();
			expect(first.attributes("icon")).toBe("i-ph-copy");
			expect(first.attributes("aria-label")).toBe(COPY_LABEL);
		} finally {
			wrapper.unmount();
		}
	});
});

function call(id: string, status: "success" | "pending"): ToolCallMessage {
	return {
		id,
		role: "tool",
		callId: id,
		toolName: "Bash",
		item: { type: "command", command: id },
		status,
		timestampMs: 1_000,
	};
}

function answer(id: string, content: string): AssistantMessage {
	return { id, role: "assistant", content, timestampMs: 1_000 };
}

const SETTLED_TURN: ConversationMessage[] = [
	{ id: "asked", role: "user", content: "Hello", timestampMs: 1_000 },
	call("settled-a", "success"),
	call("settled-b", "success"),
	answer("settled", "Done"),
];

describe("drawing a running turn", () => {
	it("draws only the running turn again on a chunk or a clock tick (fails when each one redraws every message)", async () => {
		const drawn: Node[] = [];
		const wrapper = mount(MessageList, {
			props: {
				messages: [
					...SETTLED_TURN,
					call("live-a", "success"),
					call("live-b", "pending"),
				],
				changeSets: {},
				busyChangeSetIds: new Set<string>(),
				requests: [],
				isRunning: true,
				progress: null,
				nowMs: 2_000,
				isStalled: false,
				stalledForMs: 0,
			},
			global: {
				stubs: PANEL_STUBS,
				mixins: [
					{
						updated(this: { $el: Node }) {
							drawn.push(this.$el);
						},
					},
				],
			},
		});
		const formatTime = vi.spyOn(Date.prototype, "toLocaleTimeString");

		try {
			await wrapper.setProps({ nowMs: 6_000 });
			expect(wrapper.findAll(".cb-tools__num").at(-1)?.text()).toBe("0:05");

			await wrapper.setProps({
				messages: [
					...SETTLED_TURN,
					call("live-a", "success"),
					call("live-b", "success"),
					answer("streamed", "Fir"),
				],
			});
			await wrapper.setProps({
				messages: [
					...SETTLED_TURN,
					call("live-a", "success"),
					call("live-b", "success"),
					answer("streamed", "First words"),
				],
			});

			const settled = wrapper.findAll(".message-item").slice(0, 3);
			const redrawn = settled.filter((row) =>
				drawn.some((node) => row.element.contains(node)),
			);
			expect(drawn.length).toBeGreaterThan(0);
			expect(redrawn.map((row) => row.attributes("data-role"))).toEqual([]);
			expect(formatTime).not.toHaveBeenCalled();
		} finally {
			formatTime.mockRestore();
			wrapper.unmount();
		}
	});
});

describe("the day separators", () => {
	it("reads Yesterday for the day before a clock change (fails a day counted as 24 hours)", () => {
		vi.stubEnv("TZ", "Europe/Paris");
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date(2026, 9, 26, 10, 0));
		try {
			const list = mount(MessageList, {
				props: {
					messages: [
						{
							id: "one",
							role: "user",
							content: "Hello",
							timestampMs: new Date(2026, 9, 25, 15, 0).getTime(),
						},
					],
					changeSets: {},
					busyChangeSetIds: new Set<string>(),
					requests: [],
					isRunning: false,
					progress: null,
					nowMs: 0,
					isStalled: false,
					stalledForMs: 0,
				},
				global: { stubs: PANEL_STUBS },
			});
			expect(list.find(".cb-sep").text()).toBe(
				"dms_assistant.common.yesterday",
			);
		} finally {
			vi.unstubAllEnvs();
		}
	});
});
