import type { ShallowRef } from "vue";
import type { AssistantSession } from "../runtime/assistant-session";
import type { WireValue } from "../runtime/wire-value";
import { createOnboardingApi } from "./api";
import { type ConnectController, createConnect } from "./controller";
import { ONBOARDING_QUERY_PARAM } from "./public";
import { installDeepLink } from "./runtime";

/** What the connect block takes from the dashboard once the assistant runs. */
export interface OnboardingHost {
	session: AssistantSession;
	router: {
		currentRoute: { value: { path: string; query: Record<string, string> } };
		replace: (path: string) => Promise<void>;
	};
	provided: ShallowRef<ConnectController | null>;
	/** Resolves once the app is mounted: the deep link follows the page after hydration. */
	appMounted: Promise<void>;
}

/**
 * Starts the connect block's controller in a tab where the assistant runs: provides it, reads the
 * onboarding state once, and once the app is mounted follows `?assistant=connect`. A backend that
 * does not answer yet leaves the controller unread, and the block draws nothing, until a view
 * that mounts reads again.
 */
export function startOnboarding(host: OnboardingHost): () => void {
	const { session } = host;
	const api = createOnboardingApi({
		get: (path) => session.api.get<WireValue>(path),
		post: (path, body) => session.api.post<WireValue>(path, body),
	});
	const controller = createConnect({
		api,
		openTab: (url) => void window.open(url, "_blank", "noopener"),
	});
	host.provided.value = controller;
	void controller.load().catch(() => undefined);
	let isActive = true;
	let stopLink = (): void => undefined;
	void host.appMounted
		.then(() => {
			if (!isActive) return;
			stopLink = installDeepLink({
				href: () => window.location.href,
				param: () =>
					host.router.currentRoute.value.query[ONBOARDING_QUERY_PARAM],
				replace: (path) => void host.router.replace(path),
			});
		})
		.catch(() => undefined);
	return () => {
		isActive = false;
		host.provided.value = null;
		stopLink();
		controller.stop();
	};
}
