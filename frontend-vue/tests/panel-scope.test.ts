/**
 * @fileoverview The generation mode a fresh chat starts in, what its picker says, and where its menus open.
 * @vitest-environment jsdom
 */
import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nextTick } from "vue";
import ConversationDrawer from "../app/chat/components/ConversationDrawer.vue";
import { STRIP_WIDTH_PX } from "../app/chat/constants/strip";
import type { ConversationSummary } from "../app/chat/types/conversation";
import {
	CONVERSATION_ID,
	createHarness,
	deliver,
	openPanel,
	providedSession,
	unmountPanel,
} from "./support/panel-harness";
import { PANEL_STUBS } from "./support/stubs";

beforeEach(() => {
	localStorage.setItem("dms-assistant-conversation-id", CONVERSATION_ID);
});

afterEach(() => {
	unmountPanel();
	localStorage.clear();
});

describe("the generation mode of a fresh chat", () => {
	it("starts in Code mode when the builder runs and no setting names a mode, and describes both modes in full (fails when the default goes back to MCP mode)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, { type: "settings_update", builderAvailable: true });
		await nextTick();
		const picker = panel.get(".cb-mode-btn:not(.composer-assistant)");
		expect(picker.text()).toBe("Code mode");
		expect(picker.attributes("title")).toBe(
			"Reads and edits the project's code",
		);
		const items = panel
			.findAll(".u-dropdown-item")
			.filter((item) => item.text().endsWith("mode"));
		expect(
			items.map((item) => [item.text(), item.attributes("data-description")]),
		).toEqual([
			["MCP mode", "Builder tools only: blocks, pages, tables"],
			["Code mode", "Reads and edits the project's code"],
		]);
	});

	it("colours MCP mode green and Code mode orange, on the toggle and on each menu item (fails a toggle that colours only MCP mode, or a menu whose items carry no colour)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, { type: "settings_update", builderAvailable: true });
		await nextTick();
		const picker = () => panel.get(".cb-mode-btn:not(.composer-assistant)");
		expect(picker().text()).toBe("Code mode");
		expect(picker().classes()).toContain("is-warning");
		expect(picker().classes()).not.toContain("is-success");
		const colours = panel
			.findAll(".u-dropdown-item")
			.filter((item) => item.text().endsWith("mode"))
			.map((item) => [item.text(), item.attributes("data-color")]);
		expect(colours).toEqual([
			["MCP mode", "success"],
			["Code mode", "warning"],
		]);
		deliver(harness, {
			type: "conversation_mode",
			mode: "auto",
			generationMode: "safe",
		});
		await nextTick();
		expect(picker().text()).toBe("MCP mode");
		expect(picker().classes()).toContain("is-success");
		expect(picker().classes()).not.toContain("is-warning");
	});
});

describe("the menus the panel opens", () => {
	it("shift clear of the strip at the page's right edge (fails when a menu may reach under it)", async () => {
		const panel = await openPanel(createHarness());
		const menus = panel.findAll(".u-dropdown");
		expect(menus.length).toBeGreaterThan(0);
		for (const menu of menus) {
			expect(
				Number(menu.attributes("data-collision-padding-right")),
			).toBeGreaterThanOrEqual(STRIP_WIDTH_PX);
		}
	});
});

describe("the history drawer", () => {
	function summary(generationMode?: "safe" | "vibe"): ConversationSummary {
		return {
			id: "c1",
			title: "A chat",
			createdAtMs: 0,
			updatedAtMs: 0,
			messageCount: 1,
			generationMode,
		};
	}

	function iconOf(generationMode?: "safe" | "vibe") {
		const drawer = mount(ConversationDrawer, {
			props: {
				open: true,
				conversations: [summary(generationMode)],
				activeId: "",
				nowMs: 0,
				showsAssistant: false,
			},
			global: { provide: providedSession(null), stubs: PANEL_STUBS },
		});
		return drawer.get(".convo__mode");
	}

	it.each([
		[undefined, "i-ph-code", "vibe"],
		["vibe", "i-ph-code", "vibe"],
		["safe", "i-ph-hammer", "safe"],
	] as const)(
		"draws a conversation of mode %s with %s, as its styling says (fails when an unrecorded mode shows MCP's icon with Code's styling)",
		(mode, icon, styling) => {
			const mark = iconOf(mode);
			expect(mark.attributes("name")).toBe(icon);
			expect(mark.attributes("data-mode")).toBe(styling);
		},
	);
});
