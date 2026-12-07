import { describe, expect, it } from "vitest";
import { ref } from "vue";
import { useSettings } from "../../app/chat/composables/useSettings";
import { useConversationMode } from "../../app/chat/composables/useConversationMode";
import type {
	ConversationModeState,
	ProviderName,
} from "../../app/chat/types/protocol";
import type { AppSettings } from "../../app/chat/types/settings";
import {
	acpProviders,
	defaultModeOf,
	isAcpProvider,
	parseProviderStatuses,
} from "../../app/chat/utils/providers";
import type { JsonObject } from "../../app/chat/types/json";
import type { WireEnvelope } from "../../app/chat/utils/wire-envelope";
import { DEFAULT_SETTINGS } from "../../app/chat/constants/settings";

/** A sidecar that lists a made-up ACP agent: the dashboard never names a real one. */
const ZETA = {
	available: false,
	reason: "Install @acme/zeta-cli to enable Zeta Agent.",
	code: "acp_cli_missing",
	label: "Zeta Agent",
	tier: "acp",
	signInCommand: "zeta login",
	npmPackage: "@acme/zeta-cli",
};

const WIRE_PROVIDERS = {
	claude: { available: true, label: "Anthropic (Claude)", tier: "native" },
	codex: { available: true, label: "OpenAI (Codex)", tier: "native" },
	zeta: ZETA,
	omega: { available: true, label: "Omega", tier: "acp" },
};

function settingsAfter(event: JsonObject) {
	const handlers: ((msg: WireEnvelope) => void)[] = [];
	const { settings } = useSettings({
		onMessage: (next) => {
			handlers.push(next);
			return () => undefined;
		},
	});
	for (const handler of handlers)
		handler({ type: "settings_update", ...event });
	return settings;
}

describe("the providers the sidecar lists", () => {
	it("keeps the order of the sidecar's map, natives first, with each agent's label, tier and hints (fails a parser that reorders by name or drops the ACP agents)", () => {
		const statuses = parseProviderStatuses(WIRE_PROVIDERS);
		expect(statuses.map(({ name }) => name)).toEqual([
			"claude",
			"codex",
			"zeta",
			"omega",
		]);
		expect(statuses[2]).toEqual({ name: "zeta", ...ZETA });
		expect(acpProviders(statuses).map(({ label }) => label)).toEqual([
			"Zeta Agent",
			"Omega",
		]);
	});

	it("reads an older sidecar's two bare entries as native providers named as before (fails a parser that needs the label and the tier)", () => {
		const statuses = parseProviderStatuses({
			claude: { available: true },
			codex: {
				available: false,
				reason: "Sign in.",
				code: "codex_not_signed_in",
			},
		});
		expect(statuses).toEqual([
			{
				name: "claude",
				available: true,
				label: "Anthropic (Claude)",
				tier: "native",
			},
			{
				name: "codex",
				available: false,
				reason: "Sign in.",
				code: "codex_not_signed_in",
				label: "OpenAI (Codex)",
				tier: "native",
			},
		]);
	});

	it("leaves out an entry of another shape and reads a code it does not know as no code", () => {
		const statuses = parseProviderStatuses({
			claude: { available: true },
			broken: "not a status",
			codex: { available: false, reason: "Later.", code: "from_the_future" },
		});
		expect(statuses.map(({ name }) => name)).toEqual(["claude", "codex"]);
		expect(statuses[1].code).toBeUndefined();
		expect(statuses[1].reason).toBe("Later.");
	});

	it("falls back to Claude and Codex when no map is sent", () => {
		expect(parseProviderStatuses(undefined).map(({ name }) => name)).toEqual([
			"claude",
			"codex",
		]);
	});

	it("tells an ACP agent from a native one by its tier, and an unlisted name that is not Claude or Codex by default", () => {
		const statuses = parseProviderStatuses(WIRE_PROVIDERS);
		expect(isAcpProvider(statuses, "zeta")).toBe(true);
		expect(isAcpProvider(statuses, "claude")).toBe(false);
		expect(isAcpProvider(statuses, "codex")).toBe(false);
		expect(isAcpProvider([], "unlisted")).toBe(true);
	});
});

describe("the settings the sidecar pushes", () => {
	it("holds every status in order, and the ACP default beside Claude's and Codex's", () => {
		const settings = settingsAfter({
			settings: {
				provider: "zeta",
				defaultModes: { claude: "auto", codex: "normal", acp: "acceptEdits" },
			},
			providers: WIRE_PROVIDERS,
		});
		expect(settings.value.provider).toBe("zeta");
		expect(settings.value.providers.map(({ name }) => name)).toEqual([
			"claude",
			"codex",
			"zeta",
			"omega",
		]);
		expect(settings.value.defaultModes).toEqual({
			claude: "auto",
			codex: "normal",
			acp: "acceptEdits",
		});
	});

	it("reads an older sidecar's two default modes and two providers (fails a schema that requires the ACP default)", () => {
		const settings = settingsAfter({
			settings: { defaultModes: { claude: "plan", codex: "auto" } },
			providers: { claude: { available: true }, codex: { available: true } },
		});
		expect(settings.value.defaultModes).toEqual({
			claude: "plan",
			codex: "auto",
			acp: "normal",
		});
		expect(settings.value.providers.map(({ tier }) => tier)).toEqual([
			"native",
			"native",
		]);
	});

	it("never takes Plan as the ACP default (fails a schema that lets plan through on acp)", () => {
		const settings = settingsAfter({
			settings: {
				defaultModes: { claude: "auto", codex: "auto", acp: "plan" },
			},
		});
		expect(settings.value.defaultModes.acp).toBe("normal");
	});

	it("takes an ACP agent as the chat's provider", () => {
		const settings = settingsAfter({ settings: { provider: "omega" } });
		expect(settings.value.provider).toBe("omega");
	});
});

function settingsOn(
	provider: ProviderName,
	overrides: Partial<AppSettings> = {},
) {
	return ref<AppSettings>({
		...DEFAULT_SETTINGS,
		provider,
		builderAvailable: true,
		providers: parseProviderStatuses(WIRE_PROVIDERS),
		...overrides,
	});
}

function modeOf(
	provider: ProviderName,
	said: ConversationModeState | null,
	overrides: Partial<AppSettings> = {},
) {
	return useConversationMode({
		activeId: ref("c1"),
		mode: ref(said),
		settings: settingsOn(provider, overrides),
		modes: () => ["builder", "analyst"],
		send: () => true,
	}).current.value;
}

describe("the mode a chat starts on", () => {
	it("uses the ACP default for an ACP agent, and Claude's or Codex's for those (fails a lookup that reads defaultModes[provider])", () => {
		const defaultModes = {
			claude: "auto",
			codex: "acceptEdits",
			acp: "normal",
		} as const;
		expect(defaultModeOf(defaultModes, "zeta")).toBe("normal");
		expect(defaultModeOf(defaultModes, "claude")).toBe("auto");
		expect(defaultModeOf(defaultModes, "codex")).toBe("acceptEdits");
	});

	it("reads Plan as Ask first and Safe as Code on an ACP agent, whatever it held (fails a chat that keeps the scope of the last provider)", () => {
		expect(
			modeOf("zeta", {
				assistant: "builder",
				mode: "plan",
				generationMode: "safe",
			}),
		).toEqual({ assistant: "builder", mode: "normal", generationMode: "vibe" });
		expect(
			modeOf("zeta", null, {
				generationMode: "safe",
				defaultModes: { claude: "plan", codex: "plan", acp: "acceptEdits" },
			}),
		).toEqual({
			assistant: "builder",
			mode: "acceptEdits",
			generationMode: "vibe",
		});
	});

	it.each(["claude", "codex"])("keeps Plan and Safe on %s", (provider) => {
		expect(
			modeOf(provider, {
				assistant: "builder",
				mode: "plan",
				generationMode: "safe",
			}),
		).toEqual({ assistant: "builder", mode: "plan", generationMode: "safe" });
	});
});
