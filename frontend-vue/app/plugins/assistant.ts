import {
	type DmsAppContext,
	type DmsI18n,
	defineDmsPlugin,
	useDmsRouter,
} from "#dms/frontend-module";
import { computed, markRaw, shallowRef } from "vue";
import { CHAT_I18N_KEY, type ChatI18n } from "../chat/composables/useChatI18n";
import type { ConnectController } from "../onboarding/controller";
import { ONBOARDING_KEY, SIGN_IN_BLOCK_KEY } from "../onboarding/public";
import {
	ONBOARDING_CONTROLLER_KEY,
	publicOnboarding,
} from "../onboarding/runtime";
import {
	ASSISTANT_ACTIONS_KEY,
	publicAssistantActions,
} from "../runtime/assistant-actions";
import {
	ASSISTANT_SESSION_KEY,
	type AssistantSession,
} from "../runtime/assistant-session";
import type {
	AssistantStart,
	DashboardDeps,
	ProvidedAssistant,
} from "../runtime/assistant-wiring";
import { SIDECAR_INFO_PATH, SIDE_PANEL_ID } from "../runtime/constants";
import {
	isAssistantOff,
	isEmbedded,
	isPreviewFrame,
} from "../runtime/embedding";
import { runWhileLoggedIn } from "../runtime/session-gate";
import {
	createSidecarStatusController,
	type SidecarInfoPayload,
} from "../runtime/sidecar-status";
import ConnectAssistantSlot from "../views/onboarding/ConnectAssistantSlot.vue";

/** Loads `assistant-wiring.ts`, which no page needs before a user is signed in. */
type LoadWiring = () => Promise<{
	wireAssistant: (start: AssistantStart) => () => void;
}>;

function createChatI18n(i18n: DmsI18n): ChatI18n {
	return {
		t: (key, params, plural) =>
			plural === undefined
				? i18n.t(key, params ?? {})
				: i18n.t(key, params ?? {}, plural),
		locale: computed(() => String(i18n.locale.value)),
	};
}

/**
 * Takes what it needs from the DMS before its first await, reads the sidecar
 * once the gate opens, then polls it while the sidecar comes back, until
 * `signal` aborts: the session ended, so every read and stream of the run
 * stops, the first probe included when it is still out. The code that wires
 * the assistant loads during that probe. A load that fails leaves no trace of
 * the assistant, as a probe that fails does.
 */
async function startAssistant(
	context: DmsAppContext,
	appMounted: Promise<void>,
	provided: ProvidedAssistant,
	signal: AbortSignal,
	loadWiring: LoadWiring,
): Promise<void> {
	const deps: DashboardDeps = {
		$authFetch: useAuthFetch().$authFetch,
		toaster: useToast(),
		devReload: useDevReload(),
		router: useDmsRouter(),
	};
	const controller = createSidecarStatusController((interval) =>
		useApiData<SidecarInfoPayload>(SIDECAR_INFO_PATH, {
			immediate: false,
			refreshInterval: interval,
			refreshOnPageRefresh: false,
		}),
	);
	signal.addEventListener("abort", controller.dispose, { once: true });
	const loading = loadWiring().catch(() => null);
	const isShown = await controller.init();
	const wiring = isShown ? await loading : null;
	if (signal.aborted) return;
	if (wiring === null) {
		controller.dispose();
		context.runWithContext(() => unregisterSidePanel(SIDE_PANEL_ID));
		return;
	}
	const teardown = context.runWithContext(() =>
		wiring.wireAssistant({ context, appMounted, provided, deps, controller }),
	);
	signal.addEventListener("abort", teardown, { once: true });
}

/**
 * The assistant appears for a signed-in user the backend lets chat: a first
 * probe that finds no dms-assistant backend, refuses the user, or finds the
 * sidecar disabled leaves no trace. The modes it answers decide what the tab
 * offers: an owner in development runs the Builder too, with the onboarding
 * and the mockup editor's prompts, everyone else the Analyst. The session and the
 * onboarding are provided at once, empty until that probe answers, so the panel the server rendered open and the workspace pages
 * follow them, and another module's layer finds the public onboarding. A
 * dashboard drawn in a frame (the mockup beside a build's comparison) runs no
 * assistant of its own: it would open a second stream of the same chats. A
 * `/dms-preview` frame runs nothing at all: no probe, and no panel to withdraw,
 * as `side-panel.ts` registers none there. A dashboard with the assistant off
 * probes nothing either, for the same reason.
 */
export function assistantPlugin(loadWiring: LoadWiring) {
	return defineDmsPlugin((context) => {
		if (isPreviewFrame()) return;
		const provided: ProvidedAssistant = {
			session: shallowRef<AssistantSession | null>(null),
			onboarding: shallowRef<ConnectController | null>(null),
			i18n: createChatI18n(context.$i18n),
		};
		context.vueApp.provide(ASSISTANT_SESSION_KEY, provided.session);
		context.vueApp.provide(
			ASSISTANT_ACTIONS_KEY,
			publicAssistantActions(provided.session, provided.onboarding),
		);
		context.vueApp.provide(ONBOARDING_CONTROLLER_KEY, provided.onboarding);
		context.vueApp.provide(
			ONBOARDING_KEY,
			publicOnboarding(provided.onboarding, (path) =>
				provided.session.value?.navigate(path),
			),
		);
		context.vueApp.provide(SIGN_IN_BLOCK_KEY, markRaw(ConnectAssistantSlot));
		context.vueApp.provide(CHAT_I18N_KEY, provided.i18n);
		if (isEmbedded(globalThis)) {
			context.runWithContext(() => unregisterSidePanel(SIDE_PANEL_ID));
			return;
		}
		if (isAssistantOff()) return;
		const appMounted = new Promise<void>((resolve) =>
			context.hook("app:mounted", resolve),
		);
		const { loggedIn } = useDmsUserSession();
		const stopGate = runWhileLoggedIn(
			() => loggedIn.value,
			() => {
				const run = new AbortController();
				void context.runWithContext(() =>
					startAssistant(context, appMounted, provided, run.signal, loadWiring),
				);
				return () => run.abort();
			},
		);
		context.vueApp.onUnmount(stopGate);
		import.meta.hot?.dispose(stopGate);
	});
}
