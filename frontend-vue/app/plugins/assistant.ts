import {
	type DmsAppContext,
	type DmsI18n,
	defineDmsPlugin,
	useDmsRouter,
} from "#dms/frontend-module";
import { computed, markRaw, shallowRef } from "vue";
import { CHAT_I18N_KEY, type ChatI18n } from "../chat/composables/useChatI18n";
import { ONBOARDING_PATH, ONBOARDING_STATE_KEY } from "../onboarding/contract";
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
import {
	SIDECAR_INFO_KEY,
	SIDECAR_INFO_PATH,
	SIDE_PANEL_ID,
} from "../runtime/constants";
import {
	isAssistantOff,
	isEmbedded,
	isNewMockupPage,
	isPreviewFrame,
} from "../runtime/embedding";
import { runWhileLoggedIn } from "../runtime/session-gate";
import {
	createSidecarStatusController,
	type SidecarInfoPayload,
} from "../runtime/sidecar-status";
import type { WireValue } from "../runtime/wire-value";
import ConnectAssistantSlot from "../views/onboarding/ConnectAssistantSlot.vue";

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
 * The owner's onboarding state in the New mockup page: the server's render reads it, without
 * starting a sleeping sidecar, and the browser finds the answer in the page. Both sides then draw
 * the same page, with the connect block or with what a working sign-in offers. There is none where
 * the server got no answer.
 */
async function openServedConnect(
	provided: ProvidedAssistant,
	isServerRead: boolean,
): Promise<void> {
	const served = useApiData<WireValue>(ONBOARDING_PATH, {
		key: ONBOARDING_STATE_KEY,
		query: { start: false },
		immediate: isServerRead,
		refreshOnPageRefresh: false,
	});
	const { $authFetch } = useAuthFetch();
	if (isServerRead) await served;
	const answer = served.data.value;
	if (answer === null) return;
	const { openServedOnboarding } = await import("../onboarding/install");
	provided.onboarding.value = openServedOnboarding($authFetch, answer);
}

/**
 * Takes back the controller of a page whose assistant does not start, or whose session ended, once
 * the page has hydrated with it.
 */
async function withdrawConnect(
	provided: ProvidedAssistant,
	appMounted: Promise<void>,
): Promise<void> {
	await appMounted;
	provided.onboarding.value?.stop();
	provided.onboarding.value = null;
}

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
			key: SIDECAR_INFO_KEY,
			immediate: false,
			refreshInterval: interval,
			refreshOnPageRefresh: false,
		}),
	);
	signal.addEventListener("abort", controller.dispose, { once: true });
	const withdraw = () => void withdrawConnect(provided, appMounted);
	signal.addEventListener("abort", withdraw, { once: true });
	const loading = loadWiring().catch(() => null);
	const isShown = await controller.init();
	const wiring = isShown ? await loading : null;
	if (signal.aborted) return;
	if (wiring === null) {
		controller.dispose();
		withdraw();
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
 * `/dms-preview` frame runs nothing at all. None of them, nor a dashboard with
 * the assistant off, probes or has a panel to withdraw: `side-panel.ts`
 * registers none there. On the server, it runs in the New mockup page alone,
 * to draw what the browser will, and starts nothing.
 */
export function assistantPlugin(loadWiring: LoadWiring) {
	return defineDmsPlugin(async (context) => {
		const isServer = import.meta.env.SSR;
		const isNewMockup = isNewMockupPage();
		if (isPreviewFrame() || (isServer && !isNewMockup)) return;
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
		if (isEmbedded(globalThis) || isAssistantOff()) return;
		const { loggedIn } = useDmsUserSession();
		if (isNewMockup && loggedIn.value) {
			await openServedConnect(provided, isServer).catch(() => undefined);
		}
		if (isServer) return;
		const appMounted = new Promise<void>((resolve) =>
			context.hook("app:mounted", resolve),
		);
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
