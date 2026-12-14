import { type InjectionKey, inject, type ShallowRef, watch } from "vue";
import { NEW_MOCKUP_PATH, SETTINGS_PATH } from "../runtime/constants";
import type { ConnectController } from "./controller";
import { isConnectLink } from "./deep-link";
import type { PublicOnboarding } from "./public";

/** The tab's connect controller, `null` until the assistant runs and for good where it does not. */
export type OnboardingRef = Readonly<ShallowRef<ConnectController | null>>;

export const ONBOARDING_CONTROLLER_KEY: InjectionKey<OnboardingRef> = Symbol(
	"dms-assistant:onboarding-controller",
);

/** The tab's connect controller, for a view the block draws once it exists. */
export function useOnboarding(): ConnectController {
	const controller = inject(ONBOARDING_CONTROLLER_KEY, null)?.value;
	if (controller === null || controller === undefined) {
		throw new Error(
			"An onboarding view renders inside DmsAssistantConnectAssistant",
		);
	}
	return controller;
}

/**
 * The public onboarding over the tab's controller, which may not exist yet, or ever: it opens the
 * Settings page, or the DMS new-mockup page for the connect-database step.
 */
export function publicOnboarding(
	controller: OnboardingRef,
	navigate: (path: string) => void,
): PublicOnboarding {
	return {
		get isAvailable() {
			return controller.value !== null;
		},
		open: (step) =>
			navigate(step === "connect-database" ? NEW_MOCKUP_PATH : SETTINGS_PATH),
	};
}

/** What the deep link reads of the dashboard and does to it. */
export interface DeepLinkHost {
	/** The address the browser shows. */
	href: () => string;
	/** The route's `assistant` parameter, reactive. */
	param: () => string | undefined;
	replace: (path: string) => void;
}

/**
 * Takes `?assistant=connect`, on load and after each client navigation, to the Settings page, where
 * the connect block shows. The other parameters of the page it leaves are dropped.
 */
export function installDeepLink(host: DeepLinkHost): () => void {
	return watch(
		host.param,
		() => {
			if (isConnectLink(host.href())) host.replace(SETTINGS_PATH);
		},
		{ immediate: true },
	);
}
