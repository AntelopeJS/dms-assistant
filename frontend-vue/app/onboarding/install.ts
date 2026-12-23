import type { ShallowRef } from "vue";
import type { AssistantSession } from "../runtime/assistant-session";
import type { ChatApi } from "../chat/composables/useChangeSetActions";
import { type AuthFetch, createApi } from "../runtime/dashboard-api";
import type { WireValue } from "../runtime/wire-value";
import { createOnboardingApi, parseOnboardingState } from "./api";
import type { OnboardingState } from "./contract";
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
	/** Holds the controller of {@link openServedOnboarding} already when the page was drawn from it. */
	provided: ShallowRef<ConnectController | null>;
	/** Resolves once the app is mounted, so after hydration. */
	appMounted: Promise<void>;
}

function openConnect(
	http: ChatApi,
	served?: OnboardingState,
): ConnectController {
	return createConnect({
		api: createOnboardingApi({
			get: (path) => http.get<WireValue>(path),
			post: (path, body) => http.post<WireValue>(path, body),
		}),
		openTab: (url) => void window.open(url, "_blank", "noopener"),
		served,
	});
}

/**
 * The connect block's controller over the state the server's render read, for both sides to draw
 * the page from: the server, and the browser before it hydrates.
 */
export function openServedOnboarding(
	$authFetch: AuthFetch,
	answer: WireValue,
): ConnectController {
	return openConnect(createApi($authFetch), parseOnboardingState(answer));
}

/**
 * Starts the connect block in a tab where the assistant runs: provides its controller, and once the
 * app is mounted reads the onboarding state, unless the page brought it, and follows
 * `?assistant=connect`. A state read before would hydrate a page the server drew without it. A
 * backend that does not answer yet leaves the controller unread, and the block draws nothing, until
 * a view that mounts reads again.
 */
export function startOnboarding(host: OnboardingHost): () => void {
	const controller = host.provided.value ?? openConnect(host.session.api);
	host.provided.value = controller;
	let isActive = true;
	let stopLink = (): void => undefined;
	void host.appMounted
		.then(() => {
			if (!isActive) return;
			if (!controller.isRead.value) {
				void controller.load().catch(() => undefined);
			}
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
