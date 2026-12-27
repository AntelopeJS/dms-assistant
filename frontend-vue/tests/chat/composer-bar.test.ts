/**
 * @fileoverview The composer: what its bottom row keeps when narrow, and the files it stages.
 * @vitest-environment jsdom
 */
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import Composer from "../../app/chat/components/Composer.vue";
import { CHAT_I18N_KEY } from "../../app/chat/composables/useChatI18n";
import type { ConversationModeState } from "../../app/chat/types/protocol";
import { createTestI18n } from "../support/i18n";
import { PANEL_STUBS } from "../support/stubs";

let wrapper: VueWrapper | null = null;

afterEach(() => {
	wrapper?.unmount();
	wrapper = null;
});

const BUILDER_MODE: ConversationModeState = {
	assistant: "builder",
	mode: "auto",
	generationMode: "safe",
};

function mountBar(
	mode: ConversationModeState = BUILDER_MODE,
	assistantModes: Array<"builder" | "analyst"> = ["builder", "analyst"],
	extra: { isRunning?: boolean; usageLabel?: string } = {},
): VueWrapper {
	wrapper = mount(Composer, {
		props: {
			isDisabled: false,
			isRunning: extra.isRunning ?? false,
			mode,
			provider: "claude",
			builderAvailable: true,
			isSettingsLoaded: true,
			assistantModes,
			page: null,
			usageLabel: extra.usageLabel ?? "",
			placeholder: "",
		},
		global: {
			provide: { [CHAT_I18N_KEY]: createTestI18n() },
			stubs: PANEL_STUBS,
		},
	});
	return wrapper;
}

describe("the composer's bottom row", () => {
	it("keeps the label of each selector in its own span, which the container query hides (fails when a label is a bare text node the CSS cannot reach)", () => {
		const bar = mountBar();
		const buttons = bar.findAll(".cb-mode-btn");
		expect(buttons).toHaveLength(3);
		expect(
			buttons.map((button) => button.get(".cb-mode-btn__label").text()),
		).toEqual(["Builder", "MCP mode", "Auto review"]);
	});

	it("gives every selector a title and an accessible name that survive the hidden label (fails when the approval selector has no title or its label span is dropped)", () => {
		const bar = mountBar();
		for (const button of bar.findAll(".cb-mode-btn")) {
			expect(button.attributes("title")).toBeTruthy();
			expect(button.text()).not.toBe("");
		}
	});

	it("titles the approval selector with its mode's description (fails when the title is the bare label or absent)", () => {
		const bar = mountBar();
		const approval = bar.findAll(".cb-mode-btn")[2];
		expect(approval.attributes("title")).toBe(
			createTestI18n().t("dms_assistant.panel.composer.mode_desc.auto"),
		);
	});

	it("gives the single assistant mode label the same label span (fails when the non-dropdown variant stays a bare text node)", () => {
		const bar = mountBar(
			{ assistant: "analyst", mode: "normal", generationMode: "vibe" },
			["analyst"],
		);
		const label = bar.get(".cb-mode-label");
		expect(label.attributes("title")).toBeTruthy();
		expect(label.get(".cb-mode-btn__label").text()).toBe("Analyst");
	});

	it("draws the paperclip and the send button as fixed-size controls (fails when either loses the class that stops them shrinking)", () => {
		const bar = mountBar();
		expect(bar.get('[aria-label="Attach files"]').classes()).toContain(
			"cb-fixed",
		);
		expect(bar.get(".composer-send").classes()).toContain("cb-fixed");
	});
});

describe("under the composer", () => {
	it.each([false, true])(
		"shows no keyboard hint while running is %s and the usage label alone when it has text (fails when a hint span stays)",
		(isRunning) => {
			const bar = mountBar(BUILDER_MODE, ["builder"], {
				isRunning,
				usageLabel: "12 tokens",
			});
			const last = bar.get(".cb-composer").element.lastElementChild;
			expect(last?.textContent?.trim()).toBe("12 tokens");
			expect(last?.previousElementSibling?.tagName).toBe("INPUT");
		},
	);

	it("takes no row when the usage label is empty (fails when an empty row keeps its margin)", () => {
		expect(mountBar().find(".cb-composer__usage").exists()).toBe(false);
	});

	it.each([
		[false, "Send · ↵"],
		[true, "Queue after the current turn · ↵"],
	])(
		"puts the Enter key in the send button title while running is %s (fails when the title is the bare word)",
		(isRunning, title) => {
			const bar = mountBar(BUILDER_MODE, ["builder"], { isRunning });
			expect(bar.get(".composer-send").attributes("title")).toBe(title);
		},
	);
});

describe("the composer's menus", () => {
	it("bound each menu by the panel they open from and 420 px on the real menu element (fails when the bound sits in a content style the menu never receives)", async () => {
		const panel = document.createElement("div");
		panel.className = "dms-assistant-panel";
		document.body.append(panel);
		wrapper = mount(Composer, {
			attachTo: panel,
			props: {
				isDisabled: false,
				isRunning: false,
				mode: BUILDER_MODE,
				provider: "claude",
				builderAvailable: true,
				isSettingsLoaded: true,
				assistantModes: ["builder", "analyst"],
				page: null,
				usageLabel: "",
				placeholder: "",
			},
			global: {
				provide: { [CHAT_I18N_KEY]: createTestI18n() },
				stubs: PANEL_STUBS,
			},
		});
		const menus = wrapper.findAll(".u-dropdown");
		expect(menus).toHaveLength(3);
		for (const menu of menus) await menu.trigger("toggle");
		expect(
			menus.map((menu) => [
				menu.attributes("data-boundary"),
				menu.attributes("data-content-class"),
			]),
		).toEqual(
			Array.from({ length: 3 }, () => [
				"dms-assistant-panel",
				"max-w-[min(420px,var(--reka-popper-available-width))]",
			]),
		);
		panel.remove();
	});
});

function pasteInto(bar: VueWrapper, files: File[], text = ""): Event {
	const event = new Event("paste", { bubbles: true, cancelable: true });
	Object.defineProperty(event, "clipboardData", {
		value: {
			files,
			getData: (type: string) => (type === "text/plain" ? text : ""),
			types: text === "" ? ["Files"] : ["text/plain", "Files"],
		},
	});
	bar.get("textarea").element.dispatchEvent(event);
	return event;
}

const textFile = (name: string) =>
	new File([name], name, { type: "text/plain" });
const chipNames = (bar: VueWrapper) =>
	bar.findAll(".att__name").map((chip) => chip.text());

/** Lets the FileReader of every staged file finish. */
async function readsDone(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 50));
	await flushPromises();
}

describe("the composer's files", () => {
	it("keeps two pastes in a row and a removal made while another file is read, and waits for the read before sending (fails a list copied before the read)", async () => {
		const bar = mountBar();
		pasteInto(bar, [textFile("a.txt")]);
		pasteInto(bar, [textFile("b.txt")]);
		await readsDone();
		expect(chipNames(bar)).toEqual(["a.txt", "b.txt"]);
		pasteInto(bar, [textFile("c.txt")]);
		await bar.get('button[aria-label="Remove a.txt"]').trigger("click");
		expect(bar.get(".composer-send").attributes("disabled")).toBeDefined();
		await readsDone();
		expect(chipNames(bar)).toEqual(["b.txt", "c.txt"]);
	});

	it("pastes cells copied from a spreadsheet as text, not as the picture that comes with them (fails a paste that takes the files first)", async () => {
		const bar = mountBar();
		const event = pasteInto(
			bar,
			[new File(["png"], "image.png", { type: "image/png" })],
			"Name\tTotal\nAcme\t12",
		);
		await readsDone();
		expect(event.defaultPrevented).toBe(false);
		expect(chipNames(bar)).toEqual([]);
	});
});
