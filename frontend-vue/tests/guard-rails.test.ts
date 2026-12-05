/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h, ref, type Ref } from "vue";
import GuardRails from "../app/components/GuardRails.vue";
import type { GuardRailValues } from "../app/views/guard-rails";
import type { AssistantStatus } from "../app/views/types";
import pages from "../i18n/locales/dms-assistant-pages-en-GB.json";
import views from "../i18n/locales/dms-assistant-views-en-GB.json";
import { installApiErrorPresenter } from "./support/api-error-presenter";
import { createTestI18n } from "./support/i18n";
import { DmsCardPanel } from "./support/stand-ins/DmsCardPanel";
import { DmsFieldRow } from "./support/stand-ins/DmsFieldRow";
import { URadioGroup } from "./support/stand-ins/URadioGroup";
import { USwitch } from "./support/stand-ins/USwitch";

const SETTINGS_URL = "/ai/settings";
const STATUS_URL = "/ai/status";
const NOT_SAVED = views.dms_assistant.views.guard_rails.not_saved;

type StatusRead = Pick<AssistantStatus, "disabled">;

const SETTINGS: GuardRailValues = {
	defaultModeClaude: "auto",
	defaultModeCodex: "normal",
	safeMode: true,
	alwaysAskDeletions: true,
	alwaysAskDependencies: true,
	alwaysAskBlockRemoval: true,
	allowLocalSkills: false,
	builderAvailable: true,
};

const authFetch =
	vi.fn<(url: string, request: { method: string }) => Promise<void>>();
const reads: string[] = [];
const readData: Ref<GuardRailValues | StatusRead | null>[] = [];
let answer: GuardRailValues | Error;
let status: StatusRead;
let add: ReturnType<typeof installApiErrorPresenter>["add"];

const UnavailableStateStub = defineComponent({
	name: "UnavailableState",
	props: { failure: { type: String, default: "" } },
	setup: (props) => () => h("p", { class: "unavailable" }, props.failure),
});

function useApiData(url: string) {
	reads.push(url);
	const data = ref<GuardRailValues | StatusRead | null>(null);
	const error = ref<unknown>(null);
	if (url === STATUS_URL) data.value = structuredClone(status);
	else if (answer instanceof Error) error.value = answer;
	else data.value = structuredClone(answer);
	if (url !== STATUS_URL) readData.push(data);
	return {
		data,
		error,
		status: ref(answer instanceof Error ? "error" : "success"),
		refresh: vi.fn(),
	};
}

beforeEach(() => {
	reads.length = 0;
	readData.length = 0;
	answer = SETTINGS;
	status = { disabled: false };
	authFetch.mockReset();
	authFetch.mockResolvedValue(undefined);
	({ add } = installApiErrorPresenter({
		"dms_assistant.views.guard_rails.not_saved": NOT_SAVED,
	}));
	const i18n = createTestI18n({
		dms_assistant: { ...pages.dms_assistant, ...views.dms_assistant },
	});
	vi.stubGlobal("useI18n", () => i18n);
	vi.stubGlobal("useAuthFetch", () => ({ $authFetch: authFetch }));
	vi.stubGlobal("useApiData", useApiData);
});

afterEach(() => vi.unstubAllGlobals());

async function mountCard(attrs: Record<string, string> = {}) {
	const card = mount(GuardRails, {
		attrs,
		global: {
			stubs: {
				DmsCardPanel,
				DmsFieldRow,
				URadioGroup,
				USwitch,
				USkeleton: true,
				UnavailableState: UnavailableStateStub,
			},
		},
	});
	await flushPromises();
	return card;
}

function switchOf(card: VueWrapper, label: string) {
	const found = card
		.findAll("[role=switch]")
		.find((control) => control.attributes("aria-label") === label);
	if (!found) throw new Error(`no switch labelled ${label}`);
	return found;
}

function radios(card: VueWrapper, row: number) {
	return card.findAll("[role=radiogroup]")[row].findAll("[role=radio]");
}

function radioLabelled(card: VueWrapper, row: number, label: string) {
	const found = radios(card, row).find(
		(radio) => radio.find("b").text() === label,
	);
	if (!found) throw new Error(`no radio labelled ${label} in group ${row}`);
	return found;
}

function checkedLabel(card: VueWrapper, row: number): string | undefined {
	return radios(card, row)
		.find((radio) => radio.attributes("aria-checked") === "true")
		?.find("b")
		.text();
}

const SAFE_MODE = "Safe mode";
const LOCAL_SKILLS = "Use machine-local skills";
const DEPENDENCIES = "Adding or removing dependencies";

/** A save the test answers when it chooses. */
function heldSave() {
	let accept: () => void = () => undefined;
	const answered = new Promise<void>((resolve) => {
		accept = resolve;
	});
	return { answered, accept };
}

const REFUSED = Object.assign(new Error("Forbidden"), {
	statusCode: 403,
	data: { code: "forbidden", message: "Send the header." },
});

describe("saving a guard rail from the Guard rails card", () => {
	it.each([
		["Safe mode", SAFE_MODE, { safeMode: false }],
		[
			"Adding or removing dependencies",
			"Adding or removing dependencies",
			{ alwaysAskDependencies: false },
		],
		[
			"Removing or moving Builder blocks",
			"Removing or moving Builder blocks",
			{ alwaysAskBlockRemoval: false },
		],
		["machine-local skills", LOCAL_SKILLS, { allowLocalSkills: true }],
	])(
		"saves the %s switch on its own, with the assistant UI's header",
		async (_name, label, body) => {
			const card = await mountCard();
			await switchOf(card, label).trigger("click");
			expect(authFetch).toHaveBeenCalledExactlyOnceWith(SETTINGS_URL, {
				method: "PUT",
				body: JSON.stringify(body),
				headers: {
					"content-type": "application/json",
					"x-dms-ui-assistant": "1",
				},
			});
		},
	);

	it.each([
		[0, "Plan only", { defaultModeClaude: "plan" }],
		[1, "Plan only", { defaultModeCodex: "plan" }],
		[1, "Accept edits", { defaultModeCodex: "acceptEdits" }],
		[1, "Auto review", { defaultModeCodex: "auto" }],
	])(
		"saves the default mode of row %i, %s, on its own, with the assistant UI's header",
		async (row, label, body) => {
			const card = await mountCard();
			await radioLabelled(card, row, label).trigger("click");
			expect(authFetch).toHaveBeenCalledExactlyOnceWith(SETTINGS_URL, {
				method: "PUT",
				body: JSON.stringify(body),
				headers: {
					"content-type": "application/json",
					"x-dms-ui-assistant": "1",
				},
			});
		},
	);

	it("keeps a switch where the owner put it once the save is accepted", async () => {
		const card = await mountCard();
		const control = switchOf(card, LOCAL_SKILLS);
		await control.trigger("click");
		await flushPromises();
		expect(control.attributes("aria-checked")).toBe("true");
		expect(add).not.toHaveBeenCalled();
	});

	it("puts a switch back to the confirmed value when the save is refused, and says it was not saved", async () => {
		authFetch.mockRejectedValue(
			Object.assign(new Error("Forbidden"), {
				statusCode: 403,
				data: { code: "forbidden", message: "Send the header." },
			}),
		);
		const card = await mountCard();
		const control = switchOf(card, LOCAL_SKILLS);
		await control.trigger("click");
		await flushPromises();
		expect(control.attributes("aria-checked")).toBe("false");
		expect(add).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ title: NOT_SAVED }),
		);
	});

	it("keeps the default mode the owner picked once the save is accepted", async () => {
		const card = await mountCard();
		expect(checkedLabel(card, 0)).toBe("Auto review");
		await radioLabelled(card, 0, "Plan only").trigger("click");
		await flushPromises();
		expect(checkedLabel(card, 0)).toBe("Plan only");
		expect(add).not.toHaveBeenCalled();
	});

	it("puts a default mode back to the confirmed one when the sidecar refuses it, and says it was not saved", async () => {
		authFetch.mockRejectedValue(
			Object.assign(new Error("Bad Request"), {
				statusCode: 400,
				data: { message: "codex has no auto mode" },
			}),
		);
		const card = await mountCard();
		await radioLabelled(card, 0, "Plan only").trigger("click");
		await flushPromises();
		expect(checkedLabel(card, 0)).toBe("Auto review");
		expect(add).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ title: NOT_SAVED }),
		);
	});
});

describe("what the Guard rails card shows", () => {
	it("shows what each default mode does, Codex's Auto in its own words and its Accept edits as Claude Code's", async () => {
		const card = await mountCard();
		const modes = pages.dms_assistant.settings.mode;
		expect(radioLabelled(card, 0, "Auto review").text()).toContain(
			modes.auto.description,
		);
		expect(radioLabelled(card, 1, "Auto review").text()).toContain(
			modes.auto.description_codex,
		);
		expect(radioLabelled(card, 0, "Accept edits").text()).toContain(
			modes.acceptEdits.description,
		);
		expect(radioLabelled(card, 1, "Accept edits").text()).toContain(
			modes.acceptEdits.description,
		);
	});

	it("offers the same four default modes on Claude Code and on Codex (fails a card that keeps Auto review off Codex)", async () => {
		const card = await mountCard();
		const labels = (row: number) =>
			radios(card, row).map((radio) => radio.find("b").text());
		const everyMode = ["Ask first", "Auto review", "Accept edits", "Plan only"];
		expect(labels(0)).toEqual(everyMode);
		expect(labels(1)).toEqual(everyMode);
	});

	it("shows deletions locked on, and never saves them", async () => {
		const card = await mountCard();
		const locked = switchOf(
			card,
			pages.dms_assistant.settings.always_ask_deletions.locked,
		);
		expect(locked.attributes("aria-checked")).toBe("true");
		expect(locked.attributes("disabled")).toBeDefined();
		await locked.trigger("click");
		expect(authFetch).not.toHaveBeenCalled();
	});

	it("turns Safe mode off the table, saying why, while the Builder is missing", async () => {
		answer = { ...SETTINGS, builderAvailable: false };
		const card = await mountCard();
		const control = switchOf(card, SAFE_MODE);
		expect(control.attributes("disabled")).toBeDefined();
		expect(card.text()).toContain(
			pages.dms_assistant.settings.safe_mode.builder_missing,
		);
		await control.trigger("click");
		expect(authFetch).not.toHaveBeenCalled();
	});

	it("reads and writes `/ai/settings` whatever the page passes it", async () => {
		const card = await mountCard({
			fetchUrl: "/ai/status",
			submitUrl: "/api/anything",
		});
		await switchOf(card, LOCAL_SKILLS).trigger("click");
		expect(reads.filter((url) => url !== STATUS_URL)).toEqual([SETTINGS_URL]);
		expect(authFetch.mock.calls.map(([url]) => url)).toEqual([SETTINGS_URL]);
	});

	it("leaves no translation key on screen", async () => {
		const card = await mountCard();
		expect(card.text()).not.toContain("dms_assistant.");
		expect(card.text()).toContain(views.dms_assistant.views.guard_rails.title);
	});
});

describe("a save in flight, and a sidecar that does not answer", () => {
	it("keeps an accepted value when a read answered before the save lands while it is in flight", async () => {
		const save = heldSave();
		authFetch.mockReturnValueOnce(save.answered);
		const card = await mountCard();
		const control = switchOf(card, LOCAL_SKILLS);
		await control.trigger("click");
		readData[0].value = structuredClone(SETTINGS);
		await flushPromises();
		expect(control.attributes("aria-checked")).toBe("true");
		save.accept();
		await flushPromises();
		expect(control.attributes("aria-checked")).toBe("true");
	});

	it("keeps another field's save in flight showing when one save is refused", async () => {
		const held = heldSave();
		authFetch.mockReturnValueOnce(held.answered).mockRejectedValueOnce(REFUSED);
		const card = await mountCard();
		await switchOf(card, LOCAL_SKILLS).trigger("click");
		await switchOf(card, DEPENDENCIES).trigger("click");
		await flushPromises();
		expect(switchOf(card, DEPENDENCIES).attributes("aria-checked")).toBe(
			"true",
		);
		expect(switchOf(card, LOCAL_SKILLS).attributes("aria-checked")).toBe(
			"true",
		);
		held.accept();
		await flushPromises();
		expect(switchOf(card, LOCAL_SKILLS).attributes("aria-checked")).toBe(
			"true",
		);
	});

	it("disables only the control whose save is in flight", async () => {
		authFetch.mockReturnValueOnce(heldSave().answered);
		const card = await mountCard();
		await switchOf(card, LOCAL_SKILLS).trigger("click");
		expect(switchOf(card, LOCAL_SKILLS).attributes("disabled")).toBeDefined();
		expect(switchOf(card, DEPENDENCIES).attributes("disabled")).toBeUndefined();
		await switchOf(card, LOCAL_SKILLS).trigger("click");
		expect(authFetch).toHaveBeenCalledOnce();
	});

	it("shows nothing while the module's configuration turns the sidecar off, the page's offline banner saying so alone", async () => {
		status = { disabled: true };
		answer = Object.assign(new Error("Service Unavailable"), {
			statusCode: 503,
		});
		const card = await mountCard();
		expect(card.text()).toBe("");
		expect(card.find(".unavailable").exists()).toBe(false);
	});

	it("says the assistant is not running, with no switch to flip, while the first read fails", async () => {
		answer = Object.assign(new Error("Service Unavailable"), {
			statusCode: 503,
		});
		const card = await mountCard();
		expect(card.find(".unavailable").text()).toBe("unavailable");
		expect(card.findAll("[role=switch]")).toEqual([]);
	});
});

/** The statuses of a sidecar that lists two made-up ACP agents after Claude and Codex. */
const WITH_ACP_AGENTS = {
	claude: { available: true, label: "Anthropic (Claude)", tier: "native" },
	codex: { available: true, label: "OpenAI (Codex)", tier: "native" },
	zeta: { available: true, label: "Zeta Agent", tier: "acp" },
	omega: { available: false, label: "Omega", tier: "acp" },
};

describe("the default mode of the ACP agents", () => {
	it("shows no third row while the sidecar lists no ACP agent, and for an older sidecar that sends no statuses (fails a card that always shows the row)", async () => {
		for (const providers of [
			undefined,
			{
				claude: { available: true },
				codex: { available: true },
			},
		]) {
			answer = { ...SETTINGS, providers };
			const card = await mountCard();
			expect(card.findAll("[role=radiogroup]")).toHaveLength(2);
			card.unmount();
		}
	});

	it("shows one row named after the agents the sidecar lists, in its order, without Plan only (fails a row that offers the plan option or hard-codes an agent)", async () => {
		answer = {
			...SETTINGS,
			defaultModeAcp: "acceptEdits",
			providers: WITH_ACP_AGENTS,
		};
		const card = await mountCard();
		expect(card.findAll("[role=radiogroup]")).toHaveLength(3);
		expect(card.text()).toContain("Default mode on Zeta Agent, Omega");
		expect(radios(card, 2).map((radio) => radio.find("b").text())).toEqual([
			"Ask first",
			"Auto review",
			"Accept edits",
		]);
		expect(checkedLabel(card, 2)).toBe("Accept edits");
	});

	it("words each mode of the ACP row by what the chat can do with an agent that asks only what it chooses to (fails a row that promises Claude Code's asks or safety check)", async () => {
		answer = { ...SETTINGS, providers: WITH_ACP_AGENTS };
		const card = await mountCard();
		const { mode } = pages.dms_assistant.settings;
		expect(radioLabelled(card, 2, "Ask first").text()).toContain(
			mode.normal.description_acp,
		);
		expect(radioLabelled(card, 2, "Accept edits").text()).toContain(
			mode.acceptEdits.description_acp,
		);
		expect(radioLabelled(card, 2, "Auto review").text()).toContain(
			mode.auto.description_acp,
		);
		expect(radioLabelled(card, 0, "Ask first").text()).toContain(
			mode.normal.description,
		);
	});

	it("saves the pick on its own as defaultModeAcp, with the assistant UI's header (fails a row that saves the Claude or Codex default)", async () => {
		answer = { ...SETTINGS, providers: WITH_ACP_AGENTS };
		const card = await mountCard();
		await radioLabelled(card, 2, "Accept edits").trigger("click");
		expect(authFetch).toHaveBeenCalledExactlyOnceWith(SETTINGS_URL, {
			method: "PUT",
			body: JSON.stringify({ defaultModeAcp: "acceptEdits" }),
			headers: {
				"content-type": "application/json",
				"x-dms-ui-assistant": "1",
			},
		});
	});
});
