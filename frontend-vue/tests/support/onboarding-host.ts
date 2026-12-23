import { vi } from "vitest";
import { ref, shallowRef } from "vue";
import type { ChatApi } from "../../app/chat/composables/useChangeSetActions";
import type { ConnectController } from "../../app/onboarding/controller";
import type { OnboardingState } from "../../app/onboarding/contract";
import {
	type OnboardingHost,
	startOnboarding,
} from "../../app/onboarding/install";
import { dmsStateOf, resetDmsState } from "./dms-frontend-module";
import { CLAUDE_LOGIN, onboardingState } from "./onboarding";
import { createHarness } from "./panel-harness";

/** What the DMS's dock and overlay layer hold of this module, as an empty page load holds nothing. */
export function dashboardRegistrations() {
	return {
		overlays: dmsStateOf("dms-app-overlays")?.value ?? [],
		widgets: (dmsStateOf("dms-app-widgets")?.value ?? []).map(({ id }) => id),
	};
}

export interface Backend {
	stateAnswers: Array<() => Promise<OnboardingState>>;
}

/** The page the onboarding starts in: mounted, and drawn without the state, unless a suite says otherwise. */
interface LoadedPage {
	controller?: ConnectController;
	appMounted?: Promise<void>;
}

export function startWithBackend(
	backend: Backend,
	query: Record<string, string> = {},
	page: LoadedPage = {},
) {
	resetDmsState();
	const base = createHarness();
	const route = ref({ path: "/", query });
	const provided = shallowRef<ConnectController | null>(
		page.controller ?? null,
	);
	const replace = vi.fn<(path: string) => Promise<void>>(async () => undefined);
	const api: ChatApi = {
		get: vi.fn().mockImplementation(async (path: string) => {
			if (path === "/ai/onboarding") {
				const next = backend.stateAnswers.shift();
				if (next === undefined) throw new Error("no more answers");
				return next();
			}
			throw Object.assign(new Error("not found"), { statusCode: 404 });
		}),
		post: vi.fn().mockResolvedValue(undefined),
	};
	const host: OnboardingHost = {
		session: { ...base.session, api },
		router: { currentRoute: route, replace },
		provided,
		appMounted: page.appMounted ?? Promise.resolve(),
	};
	const stop = startOnboarding(host);
	return { provided, api, replace, stop };
}

export const SIGNED_IN = async () => onboardingState({ claude: CLAUDE_LOGIN });

export const SIGNED_OUT_STATE = async () => onboardingState();

export function resetBrowser(): void {
	window.history.pushState({}, "", "/");
}
