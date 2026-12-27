/**
 * @fileoverview The markdown component's output.
 * @vitest-environment jsdom
 */
import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import MarkdownContent from "../../app/chat/components/MarkdownContent.vue";
import { UButton } from "../support/stand-ins/UButton";

const STREAMED_RENDER_DELAY_MS = 50;

const FIRST = "  const x = '<one>';\n";
const SECOND = "x\n\t+ y;\n";
const START = "See `x`:\n\n```ts\n" + FIRST + "```\n\nThen:\n\n```ts\n";
const COMPLETE = START + SECOND + "```";
const COPY_CODE = "dms_assistant.panel.copy_code";
const COPIED = "dms_assistant.common.copied";

function mountMarkdown(props: {
	content: string;
	copyCode?: boolean;
	isStreaming?: boolean;
}) {
	return mount(MarkdownContent, {
		attachTo: document.body,
		props,
		global: { components: { UButton } },
	});
}

const ANSWER =
	"See [the docs](https://antelopejs.com).\n\n- one\n- two\n\n<img src=x onerror=alert(1)>";

const LINK =
	'<p>See <a href="https://antelopejs.com" target="_blank" rel="noopener noreferrer">the docs</a>.</p>\n';
const RAW_HTML_AS_TEXT = "<p>&lt;img src=x onerror=alert(1)&gt;</p>\n";

function list(last: string): string {
	return `<ul>\n<li>one</li>\n<li>${last}</li>\n</ul>\n`;
}

function scopeOf(wrapper: VueWrapper): string {
	const root: unknown = wrapper.element;
	const attributes = root instanceof Element ? [...root.attributes] : [];
	const scope = attributes.find((attribute) =>
		attribute.name.startsWith("data-v-"),
	);
	expect(scope).toBeDefined();
	return scope?.name ?? "";
}

/**
 * The markup the `v-html` version rendered for the same blocks: one
 * `display: contents` wrapper per block, each carrying the component's scope
 * id so its `:deep` styles reach the content.
 */
function expectBlocks(wrapper: VueWrapper, blocks: string[]): void {
	const scope = scopeOf(wrapper);
	const inner = blocks
		.map(
			(block) => `<div ${scope}="" class="chat-markdown-block">${block}</div>`,
		)
		.join("");
	expect(wrapper.element.outerHTML).toBe(
		`<div ${scope}="" class="chat-markdown">${inner}</div>`,
	);
}

function expectNoScriptVector(wrapper: VueWrapper): void {
	expect(wrapper.element.querySelector("img, script, [onerror]")).toBeNull();
}

async function nextFrame(): Promise<void> {
	vi.advanceTimersByTime(STREAMED_RENDER_DELAY_MS);
	await nextTick();
}

describe("MarkdownContent", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it("copies only the selected code, preserving whitespace and excluding button text", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal("navigator", { clipboard: { writeText } });
		const wrapper = mountMarkdown({ content: COMPLETE, copyCode: true });
		await nextTick();
		const buttons = wrapper.findAll("button");
		expect(buttons.map((button) => button.text())).toEqual([
			COPY_CODE,
			COPY_CODE,
		]);

		for (const button of buttons) {
			await button.trigger("click");
			await nextTick();
			expect(button.text()).toBe(COPIED);
			expect(button.attributes("icon")).toBe("i-ph-check");
		}
		expect(writeText.mock.calls).toEqual([[FIRST], [SECOND]]);
		expect(buttons[0].text()).toBe(COPY_CODE);
		await vi.advanceTimersByTimeAsync(1_600);
		expect(buttons[1].text()).toBe(COPY_CODE);
		wrapper.unmount();
	});

	it("skips empty snippets without dropping whitespace-only code", async () => {
		const wrapper = mountMarkdown({
			content: "~~~\n~~~\n\n~~~\n\t\n~~~",
			copyCode: true,
		});
		await nextTick();
		const [empty, indented] = wrapper.findAll("pre");
		expect(empty.find("button").exists()).toBe(false);
		expect(indented.get("button").text()).toBe(COPY_CODE);
		wrapper.unmount();
	});

	it("keeps a settled block copyable without offering the streaming tail", async () => {
		const wrapper = mountMarkdown({
			content: START + "x",
			isStreaming: true,
			copyCode: true,
		});
		await nextFrame();
		const blocks = wrapper.findAll("pre");
		expect(blocks[0].get("button").text()).toBe(COPY_CODE);
		expect(blocks[1].find("button").exists()).toBe(false);

		await wrapper.setProps({ content: COMPLETE, isStreaming: false });
		expect(wrapper.findAll("pre button")).toHaveLength(2);
		await wrapper.setProps({ content: "Just `inline`." });
		expect(wrapper.find("button").exists()).toBe(false);
		wrapper.unmount();
	});

	it("keeps focus and delayed feedback on the second identical snippet when streaming ends", async () => {
		let finish = (): void => undefined;
		const pending = new Promise<void>((resolve) => {
			finish = resolve;
		});
		const writeText = vi.fn(() => pending);
		vi.stubGlobal("navigator", { clipboard: { writeText } });
		const wrapper = mountMarkdown({
			content: START + FIRST + "```\n\nDone.",
			isStreaming: true,
			copyCode: true,
		});
		await nextFrame();
		const button = wrapper.findAll("button")[1];
		button.element.focus();
		await button.trigger("click");
		await wrapper.setProps({ isStreaming: false });
		finish();
		await vi.advanceTimersByTimeAsync(0);
		const [first, second] = wrapper.findAll("button");
		expect(writeText.mock.calls).toEqual([[FIRST]]);
		expect(first.text()).toBe(COPY_CODE);
		expect(second.text()).toBe(COPIED);
		expect(document.activeElement).toBe(second.element);
		wrapper.unmount();
	});

	it("does not confirm a rejected clipboard write", async () => {
		const writeText = vi.fn().mockRejectedValue(new Error("Unavailable"));
		vi.stubGlobal("navigator", { clipboard: { writeText } });
		const wrapper = mountMarkdown({ content: COMPLETE, copyCode: true });
		await nextTick();
		const button = wrapper.get("pre button");
		await button.trigger("click");
		await nextTick();
		expect(writeText).toHaveBeenCalledWith(FIRST);
		expect(button.text()).toBe(COPY_CODE);
		wrapper.unmount();
	});

	it("renders a finished answer as one block, with raw HTML shown as text", () => {
		const wrapper = mountMarkdown({ content: ANSWER });
		expectBlocks(wrapper, [LINK + list("two") + RAW_HTML_AS_TEXT]);
		expectNoScriptVector(wrapper);
	});

	it("renders a streaming answer once a frame, settled blocks apart from the open one", async () => {
		const wrapper = mountMarkdown({
			content: ANSWER.slice(0, 50),
			isStreaming: true,
		});
		expectBlocks(wrapper, [""]);

		await nextFrame();
		expectBlocks(wrapper, [LINK, list("t")]);

		await wrapper.setProps({ content: ANSWER });
		await nextFrame();
		expectBlocks(wrapper, [LINK, list("two"), RAW_HTML_AS_TEXT]);
		expectNoScriptVector(wrapper);

		await wrapper.setProps({ isStreaming: false });
		expectBlocks(wrapper, [LINK + list("two") + RAW_HTML_AS_TEXT]);
	});
});
