/**
 * @fileoverview The assistant's strip: its marker for the host, its toggle and its label.
 * @vitest-environment jsdom
 */
import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, nextTick, ref } from "vue";
import { mountFoldBar } from "../../app/runtime/fold-bar";
import FoldBar from "../../app/chat/components/FoldBar.vue";
import {
	CHAT_I18N_KEY,
	type ChatI18n,
} from "../../app/chat/composables/useChatI18n";
import type { LauncherState } from "../../app/runtime/launcher-state";
import { PANEL_STUBS } from "../support/stubs";

let wrapper: VueWrapper | null = null;

afterEach(() => {
	wrapper?.unmount();
	wrapper = null;
});

function mountStrip(
	isOpen: boolean,
	onToggle: () => void = () => undefined,
	i18n?: ChatI18n,
): VueWrapper {
	wrapper = mount(FoldBar, {
		props: {
			isOpen: ref(isOpen),
			state: ref<LauncherState>("connected"),
			onToggle,
		},
		global: {
			provide: i18n ? { [CHAT_I18N_KEY]: i18n } : {},
			stubs: PANEL_STUBS,
		},
	});
	return wrapper;
}

describe("the assistant's strip", () => {
	it("marks itself as a side rail, so the DMS keeps room for it beside docked surfaces", () => {
		expect(mountStrip(false).find("[data-dms-side-rail]").exists()).toBe(true);
	});

	it("stays drawn while the panel is open and says so (fails when the strip hides with the panel)", () => {
		const open = mountStrip(true);
		expect(open.find("[data-dms-side-rail]").exists()).toBe(true);
		expect(open.get("button").attributes("aria-expanded")).toBe("true");
		open.unmount();
		expect(mountStrip(false).get("button").attributes("aria-expanded")).toBe(
			"false",
		);
	});

	it("exposes the open state to the CSS that hides it beside the open drawer (fails when the aside carries no data-open)", () => {
		const open = mountStrip(true);
		expect(open.get("[data-dms-side-rail]").attributes("data-open")).toBe(
			"true",
		);
		open.unmount();
		expect(
			mountStrip(false).get("[data-dms-side-rail]").attributes("data-open"),
		).toBeUndefined();
	});

	it("draws the rail button with the launcher state and the assistant's name (fails when the extraction drops the state from the button)", () => {
		const strip = mountStrip(false);
		expect(strip.get("button").attributes("data-state")).toBe("connected");
		expect(strip.get("button").text()).toBe("dms_assistant.panel.assistant");
	});

	it("toggles the panel from its button (fails when the strip only opens it)", async () => {
		const onToggle = vi.fn();
		await mountStrip(true, onToggle).get("button").trigger("click");
		expect(onToggle).toHaveBeenCalledTimes(1);
	});

	it("names the assistant once the locale's messages load after it mounted", async () => {
		const messages = ref(new Map<string, string>());
		const strip = mountStrip(false, undefined, {
			t: (key) => messages.value.get(key) ?? "",
			locale: ref("en-GB"),
		});
		messages.value = new Map([["dms_assistant.panel.launcher", "Assistant"]]);
		await nextTick();
		expect(strip.get("button").attributes("aria-label")).toBe(
			"Assistant (Ctrl+Shift+K)",
		);
	});
});

describe("the assistant's strip, for assistive technology", () => {
	it("names its landmark and points its button at the open panel (fails when the aside has no name or the button no aria-controls)", () => {
		const open = mountStrip(true);
		expect(open.get("aside").attributes("aria-label")).toBeTruthy();
		expect(open.get("button").attributes("aria-controls")).toBe(
			"dms-side-panel-dms-assistant:assistant",
		);
		open.unmount();
		expect(
			mountStrip(false).get("button").attributes("aria-controls"),
		).toBeUndefined();
	});

	it("mounts between the page and the DMS's overlay layer, so the strip paints above the page and its menus paint above the strip (fails when the strip is prepended or appended to the body)", () => {
		const page = document.createElement("div");
		const overlays = document.createElement("div");
		overlays.id = "dms-overlays";
		document.body.append(page, overlays);
		const stop = mountFoldBar(
			createApp({}),
			{
				isOpen: ref(false),
				open: () => undefined,
				close: () => undefined,
				toggle: () => undefined,
			},
			ref<LauncherState>("connected"),
		);
		const host = document.querySelector("[data-dms-side-rail]")?.parentElement;
		expect(host?.compareDocumentPosition(page)).toBe(
			Node.DOCUMENT_POSITION_PRECEDING,
		);
		expect(host?.compareDocumentPosition(overlays)).toBe(
			Node.DOCUMENT_POSITION_FOLLOWING,
		);
		stop();
		page.remove();
		overlays.remove();
	});
});
