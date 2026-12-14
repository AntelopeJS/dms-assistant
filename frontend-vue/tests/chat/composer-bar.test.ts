/**
 * @fileoverview The composer's bottom row: what stays when the row is narrow.
 * @vitest-environment jsdom
 */
import { mount, type VueWrapper } from "@vue/test-utils";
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
): VueWrapper {
	wrapper = mount(Composer, {
		props: {
			isDisabled: false,
			isRunning: false,
			mode,
			provider: "claude",
			builderAvailable: true,
			isSettingsLoaded: true,
			assistantModes,
			page: null,
			usageLabel: "",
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

describe("the composer's menus", () => {
	it("bound each menu by the width of the panel they open from (fails when the menu keeps its own content width and spills past the panel)", async () => {
		const panel = document.createElement("div");
		panel.className = "dms-assistant-panel";
		panel.getBoundingClientRect = () => new DOMRect(0, 0, 320, 600);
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
		expect(menus.map((menu) => menu.attributes("data-max-width"))).toEqual([
			"320px",
			"320px",
			"320px",
		]);
		panel.remove();
	});
});
