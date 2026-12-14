/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import type { VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nextTick } from "vue";
import {
	CONVERSATION_ID,
	createHarness,
	deliver,
	openPanel,
	unmountPanel,
} from "./support/panel-harness";

beforeEach(() => {
	localStorage.setItem("dms-assistant-conversation-id", CONVERSATION_ID);
});

afterEach(() => {
	unmountPanel();
	localStorage.clear();
});

const SETTINGS = {
	defaultModes: { claude: "auto", codex: "normal" },
	thinking: "medium",
	generationMode: "safe",
	allowLocalSkills: false,
};

const PROVIDERS = {
	claude: { available: true },
	codex: { available: true },
};

function modePill(panel: VueWrapper) {
	const pills = panel.findAll(".cb-mode-btn");
	return pills[pills.length - 1];
}

function pickerItems(panel: VueWrapper): string[] {
	const menu = modePill(panel).element.closest(".u-dropdown");
	return Array.from(menu?.querySelectorAll(".u-dropdown-item") ?? []).map(
		(item) => item.textContent?.trim() ?? "",
	);
}

async function useProvider(
	harness: ReturnType<typeof createHarness>,
	provider: "claude" | "codex",
): Promise<void> {
	deliver(harness, {
		type: "settings_update",
		settings: { ...SETTINGS, provider },
		providers: PROVIDERS,
	});
	await nextTick();
}

describe("the approval mode pill", () => {
	it("shows Auto review on a fresh Claude chat, without danger styling", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await useProvider(harness, "claude");
		const pill = modePill(panel);
		expect(pill.text()).toBe("Auto review");
		expect(pickerItems(panel)).toContain("Auto review");
	});

	it("reads Auto review on Codex for a chat holding auto, and offers it (fails a pill that still falls back to Ask first on Codex)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await useProvider(harness, "codex");
		deliver(harness, {
			type: "conversation_mode",
			mode: "auto",
			generationMode: "safe",
		});
		await nextTick();
		expect(modePill(panel).text()).toBe("Auto review");
		expect(pickerItems(panel)).toEqual(
			expect.arrayContaining(["Ask first", "Auto review", "Accept edits"]),
		);
	});

	it.each(["claude", "codex"] as const)(
		"lists the same four modes on %s (fails a menu that keeps a shorter list for one provider)",
		async (provider) => {
			const harness = createHarness();
			const panel = await openPanel(harness);
			await useProvider(harness, provider);
			expect(pickerItems(panel)).toEqual([
				"Ask first",
				"Auto review",
				"Accept edits",
				"Plan only",
				"Default for new chats",
			]);
		},
	);

	it.each(["claude", "codex"] as const)(
		"offers no Full auto in the %s mode menu",
		async (provider) => {
			const harness = createHarness();
			const panel = await openPanel(harness);
			await useProvider(harness, provider);
			const items = pickerItems(panel);
			expect(items.length).toBeGreaterThan(0);
			expect(items.filter((item) => /full auto/i.test(item))).toEqual([]);
		},
	);

	function descriptionOf(panel: VueWrapper, label: string): string {
		const item = panel
			.findAll(".u-dropdown-item")
			.find((candidate) => candidate.text() === label);
		return item?.attributes("data-description") ?? "";
	}

	it("describes Accept edits the same on Codex as on Claude Code (fails a menu that still says Accept edits works as Ask first on Codex)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await useProvider(harness, "claude");
		const onClaude = descriptionOf(panel, "Accept edits");
		await useProvider(harness, "codex");
		expect(onClaude).not.toBe("");
		expect(descriptionOf(panel, "Accept edits")).toBe(onClaude);
		expect(onClaude).not.toContain("works as Ask first");
	});

	it("describes Auto on Codex as applying file edits like Accept edits, not as a reviewer approving them on its own (fails a menu that promises Codex's Auto the Claude description)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await useProvider(harness, "codex");
		const description = descriptionOf(panel, "Auto review");
		expect(description).toContain("like Accept edits");
		expect(description).not.toContain("Approves routine actions");
		await useProvider(harness, "claude");
		expect(descriptionOf(panel, "Auto review")).toContain(
			"Approves routine actions",
		);
	});

	it("says Auto review is not available, naming the model", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		deliver(harness, {
			type: "notice",
			notice: {
				kind: "auto_unavailable",
				model: "claude-haiku-4-5",
				timestampMs: Date.now(),
			},
		});
		await nextTick();
		const notice = panel.find(".cb-notice");
		expect(notice.text()).toContain("Auto review isn't available here.");
		expect(notice.text()).toContain(
			"claude-haiku-4-5, this plan or a setting doesn't allow it.",
		);
	});
});
