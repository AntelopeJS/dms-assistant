import { type Mock, vi } from "vitest";
import { shallowRef } from "vue";
import { CHAT_I18N_KEY } from "../../app/chat/composables/useChatI18n";
import type { OnboardingApi } from "../../app/onboarding/api";
import type {
	OnboardingState,
	ProviderLogin,
	ProviderStatus,
} from "../../app/onboarding/contract";
import {
	type ConnectController,
	createConnect,
} from "../../app/onboarding/controller";
import { ONBOARDING_CONTROLLER_KEY } from "../../app/onboarding/runtime";
import views from "../../i18n/locales/dms-assistant-views-en-GB.json";
import { createTestI18n } from "./i18n";
import { UCheckbox } from "./stand-ins/UCheckbox";
import { UFormField } from "./stand-ins/UFormField";
import { PANEL_STUBS } from "./stubs";

export const SIGNED_OUT: ProviderLogin = { status: "signed-out" };
export const UNCHECKED: ProviderLogin = { status: "unchecked" };

/** Claude and Codex, as a sidecar that lists no other provider sends them. */
export const NATIVE_STATUSES: readonly ProviderStatus[] = [
	{
		name: "claude",
		available: true,
		label: "Anthropic (Claude)",
		tier: "native",
	},
	{ name: "codex", available: true, label: "OpenAI (Codex)", tier: "native" },
];

/** A made-up ACP agent: the dashboard never names one, so tests invent theirs. */
export function acpStatus(
	name: string,
	overrides: Partial<ProviderStatus> = {},
): ProviderStatus {
	return {
		name,
		available: true,
		label: `${name} Agent`,
		tier: "acp",
		signInCommand: `${name}-cli login`,
		npmPackage: `@acme/${name}-cli`,
		...overrides,
	};
}

export const CLAUDE_LOGIN: ProviderLogin = {
	status: "signed-in",
	source: "saved",
	email: "owner@example.com",
	plan: "max",
};

export function onboardingState(
	logins: Partial<OnboardingState["logins"]> = {},
	overrides: Partial<OnboardingState> = {},
): OnboardingState {
	return {
		provider: "claude",
		providers: NATIVE_STATUSES,
		logins: { claude: SIGNED_OUT, codex: SIGNED_OUT, ...logins },
		...overrides,
	};
}

export interface OnboardingHarness {
	controller: ConnectController;
	api: {
		readState: ReturnType<typeof vi.fn<OnboardingApi["readState"]>>;
		checkClaudeToken: ReturnType<
			typeof vi.fn<OnboardingApi["checkClaudeToken"]>
		>;
		setProvider: ReturnType<typeof vi.fn<OnboardingApi["setProvider"]>>;
		checkAcp: ReturnType<typeof vi.fn<OnboardingApi["checkAcp"]>>;
		finishCodexSignIn: ReturnType<
			typeof vi.fn<OnboardingApi["finishCodexSignIn"]>
		>;
	};
	openTab: Mock<(url: string) => void>;
	/** What a mounted view injects: the controller and the views' English strings. */
	provide: ReturnType<typeof provided>;
}

function provided(controller: ConnectController) {
	return {
		[ONBOARDING_CONTROLLER_KEY]: shallowRef(controller),
		[CHAT_I18N_KEY]: createTestI18n(views),
	};
}

export interface HarnessOptions {
	state?: OnboardingState;
	/** The state the page was drawn from. */
	served?: OnboardingState;
}

/** A controller over a backend that answers `state` until a test says otherwise. */
export function createOnboardingHarness(
	options: HarnessOptions = {},
): OnboardingHarness {
	const state = options.state ?? onboardingState();
	const api = {
		readState: vi.fn<OnboardingApi["readState"]>(async () => state),
		checkClaudeToken: vi.fn<OnboardingApi["checkClaudeToken"]>(async () => ({
			ok: false,
			reason: "rejected" as const,
		})),
		setProvider: vi.fn<OnboardingApi["setProvider"]>(async (provider) => ({
			...state,
			provider,
		})),
		checkAcp: vi.fn<OnboardingApi["checkAcp"]>(async () => state),
		finishCodexSignIn: vi.fn<OnboardingApi["finishCodexSignIn"]>(
			async () => undefined,
		),
	};
	const openTab = vi.fn<(url: string) => void>();
	const controller = createConnect({ api, openTab, served: options.served });
	return { controller, api, openTab, provide: provided(controller) };
}

/** The Nuxt UI and DMS components the connect block draws, as light stand-ins. */
export const ONBOARDING_STUBS = {
	...PANEL_STUBS,
	UCheckbox,
	UFormField,
	DmsIconWell: true,
};
