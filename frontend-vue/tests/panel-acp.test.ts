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
	defaultModes: { claude: "auto", codex: "normal", acp: "normal" },
	thinking: "medium",
	generationMode: "safe",
	allowLocalSkills: false,
};

/** Made-up ACP agents: the dashboard never names a real one. */
const PROVIDERS = {
	claude: { available: true, label: "Anthropic (Claude)", tier: "native" },
	codex: { available: true, label: "OpenAI (Codex)", tier: "native" },
	zeta: {
		available: true,
		label: "Zeta Agent",
		tier: "acp",
		signInCommand: "zeta login",
		npmPackage: "@acme/zeta-cli",
	},
	omega: {
		available: false,
		reason: "Install @acme/omega-cli to enable Omega.",
		code: "acp_cli_missing",
		label: "Omega",
		tier: "acp",
		signInCommand: "omega auth",
		npmPackage: "@acme/omega-cli",
	},
};

async function useProvider(
	harness: ReturnType<typeof createHarness>,
	provider: string,
): Promise<void> {
	deliver(harness, {
		type: "settings_update",
		settings: { ...SETTINGS, provider },
		builderAvailable: true,
		providers: PROVIDERS,
	});
	await nextTick();
}

/** The scope pill and the approval-mode pill, in the composer's order. */
function pills(panel: VueWrapper) {
	const found = panel.findAll(".cb-mode-btn");
	return { scope: found[found.length - 2], mode: found[found.length - 1] };
}

function menuOf(pill: ReturnType<typeof pills>["scope"]) {
	const menu = pill.element.closest(".u-dropdown");
	return {
		items: Array.from(menu?.querySelectorAll(".u-dropdown-item") ?? []).map(
			(item) => item.textContent?.trim() ?? "",
		),
		notes: Array.from(menu?.querySelectorAll(".u-dropdown-label") ?? []).map(
			(label) => label.textContent?.trim() ?? "",
		),
		descriptionOf: (label: string) =>
			Array.from(menu?.querySelectorAll(".u-dropdown-item") ?? [])
				.find((item) => item.textContent?.trim() === label)
				?.getAttribute("data-description") ?? "",
	};
}

const ACP_NOTE =
	"Zeta Agent writes files itself, so the chat can neither keep it to the builder nor stop its writes. Each turn's edits land as one change set you can undo.";

describe("the composer before the settings arrive", () => {
	it("shows no scope or mode menu until the stream sends the settings, then the ones of the agent (fails a composer drawn from default settings that offers MCP mode as unavailable on an ACP agent)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		const assistantOnly = panel.findAll(".cb-mode-btn").length;
		expect(assistantOnly).toBe(1);
		expect(panel.text()).not.toContain("Needs the Builder");
		await useProvider(harness, "zeta");
		expect(panel.findAll(".cb-mode-btn")).toHaveLength(assistantOnly + 2);
		expect(menuOf(pills(panel).scope).items).toEqual(["Code mode"]);
	});
});

describe("the composer on an ACP agent", () => {
	it("offers neither Safe nor Plan, and says in each menu which agent and why (fails a composer that keeps both on a second tier)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await useProvider(harness, "zeta");
		const scope = menuOf(pills(panel).scope);
		const mode = menuOf(pills(panel).mode);
		expect(scope.items).toEqual(["Code mode"]);
		expect(scope.notes).toEqual([ACP_NOTE]);
		expect(mode.items).toEqual([
			"Ask first",
			"Auto review",
			"Accept edits",
			"Default for new chats",
		]);
		expect(mode.notes).toContain(ACP_NOTE);
	});

	it("words each mode by what the chat can do with an agent that asks only what it chooses to (fails a menu that promises Claude Code's asks or safety check)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await useProvider(harness, "zeta");
		const mode = menuOf(pills(panel).mode);
		expect(mode.descriptionOf("Ask first")).toBe(
			"Shows you each permission request the agent makes. The agent decides what to ask: one that asks nothing runs unasked.",
		);
		expect(mode.descriptionOf("Accept edits")).toMatch(
			/^Applies the edits the agent asks to make/,
		);
		expect(mode.descriptionOf("Auto review")).toBe(
			"Same as Accept edits on this agent.",
		);
	});

	it("shows a chat that held Safe and Plan as Code mode and Ask first (fails a pill that shows the scope of the previous provider)", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await useProvider(harness, "claude");
		deliver(harness, {
			type: "conversation_mode",
			mode: "plan",
			generationMode: "safe",
		});
		await nextTick();
		expect(pills(panel).scope.text()).toBe("MCP mode");
		await useProvider(harness, "zeta");
		expect(pills(panel).scope.text()).toBe("Code mode");
		expect(pills(panel).mode.text()).toBe("Ask first");
	});

	it("stays usable while the ACP agent is available, and can't run with the install notice when its CLI is missing", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await useProvider(harness, "zeta");
		expect(panel.find(".cb-provider").exists()).toBe(false);
		await useProvider(harness, "omega");
		const notice = panel.find(".cb-provider");
		expect(notice.text()).toContain("Omega can't run.");
		expect(notice.text()).toContain("Install @acme/omega-cli to enable Omega.");
		expect(panel.find("textarea").attributes("disabled")).toBeDefined();
	});
});

describe("the composer on Claude Code and Codex", () => {
	it.each(["claude", "codex"])(
		"keeps Safe, Plan and no ACP line on %s (fails a gate that hides them on every provider)",
		async (provider) => {
			const harness = createHarness();
			const panel = await openPanel(harness);
			await useProvider(harness, provider);
			const scope = menuOf(pills(panel).scope);
			const mode = menuOf(pills(panel).mode);
			expect(scope.items).toEqual(["MCP mode", "Code mode"]);
			expect(scope.notes).toEqual([]);
			expect(mode.items).toEqual([
				"Ask first",
				"Auto review",
				"Accept edits",
				"Plan only",
				"Default for new chats",
			]);
			expect(mode.notes).toEqual(["Approval mode · this chat"]);
		},
	);
});

describe("the history drawer", () => {
	it("names the agent of an ACP conversation from the sidecar's statuses, and leaves Claude Code's unlabelled", async () => {
		const harness = createHarness();
		const panel = await openPanel(harness);
		await useProvider(harness, "claude");
		document.dispatchEvent(
			new KeyboardEvent("keydown", { key: "j", metaKey: true }),
		);
		deliver(harness, {
			type: "conversation_list",
			conversations: [
				{
					id: "c-zeta",
					title: "On the second tier",
					createdAtMs: 1,
					updatedAtMs: Date.now(),
					messageCount: 2,
					provider: "zeta",
				},
				{
					id: "c-claude",
					title: "On Claude",
					createdAtMs: 1,
					updatedAtMs: Date.now(),
					messageCount: 2,
					provider: "claude",
				},
				{
					id: "c-codex",
					title: "On Codex",
					createdAtMs: 1,
					updatedAtMs: Date.now(),
					messageCount: 2,
					provider: "codex",
				},
			],
		});
		await nextTick();
		const rows = panel.findAll(".convo");
		const row = (title: string) =>
			rows.find((item) => item.text().includes(title))?.text() ?? "";
		expect(row("On the second tier")).toContain("Zeta Agent");
		expect(row("On Codex")).toContain("Codex");
		expect(row("On Claude")).not.toContain("Claude Code");
	});
});
