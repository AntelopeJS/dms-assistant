import type { DmsAppContext, useDmsRouter } from "#dms/frontend-module";
import { type App, computed, ref, type ShallowRef } from "vue";
import type { ChatI18n } from "../chat/composables/useChatI18n";
import type { ChatApi } from "../chat/composables/useChangeSetActions";
import type { CurrentPage } from "../chat/types/conversation";
import type { AssistantMode } from "../chat/types/protocol";
import type { ConnectController } from "../onboarding/controller";
import { startOnboarding } from "../onboarding/install";
import {
	type AssistantStatusPayload,
	createAssistantActivity,
	type OpenAssistantStatusRead,
} from "./assistant-activity";
import {
	type AssistantCommandActions,
	paletteAssistant,
	paletteSource,
} from "./assistant-commands";
import {
	createAssistantChannel,
	followPanel,
	followSidecarStatus,
	installHostState,
} from "./assistant-channel";
import { installApprovalTitle } from "./approval-title";
import { installAssistantNotifications } from "./assistant-notifications";
import type { AssistantSession, ChatPanelState } from "./assistant-session";
import { createSession, jsonPost } from "./assistant-session-factory";
import { parseAssistantAccess } from "../chat/utils/access";
import { followAssistantAccess } from "./assistant-access";
import {
	ACCESS_PATH,
	CHANGES_PATH,
	COMMAND_PALETTE_ASSISTANT_ID,
	COMMAND_PALETTE_SOURCE_ID,
	RESTART_PATH,
	SIDECAR_STATUS_CONNECTED,
	SIDE_PANEL_ID,
	STATUS_PATH,
} from "./constants";
import { installAssistantPromptListener } from "./assistant-prompt";
import {
	followAnalystActions,
	installDashboardRefresh,
} from "./dashboard-actions";
import { createHostCommandDispatcher, createNavigator } from "./host-commands";
import { createLauncherState } from "./launcher-state";
import { mountFoldBar } from "./fold-bar";
import {
	createMockupRuns,
	dispatchMockupRun,
	installMockupRunAnswers,
	routePrompt,
} from "./mockup-runs";
import { installToggleShortcut } from "./shortcuts";
import type { SidecarStatusController } from "./sidecar-status";
import { createStreamHolds } from "./stream-holds";
import type { TypedMessage } from "./typed-message";

type AuthFetch = ReturnType<typeof useAuthFetch>["$authFetch"];
type Toaster = ReturnType<typeof useToast>;

type PostBody = Parameters<ChatApi["post"]>[1];

function createApi($authFetch: AuthFetch): ChatApi {
	return {
		get: <T>(path: string) => $authFetch<T>(path),
		post: <T>(path: string, body?: PostBody) =>
			$authFetch<T>(path, jsonPost(JSON.stringify(body ?? {}))),
	};
}

/** What the plugin takes from the DMS before its first await, while in context. */
export interface DashboardDeps {
	$authFetch: AuthFetch;
	toaster: Toaster;
	devReload: ReturnType<typeof useDevReload>;
	router: ReturnType<typeof useDmsRouter>;
}

/**
 * The panel's strip on the right edge, for every user who chats. The mockup
 * editor's prompts reach only a user who may run the Builder.
 */
function installStrip(app: App, session: AssistantSession): () => void {
	const unmountBar = mountFoldBar(app, session.panel, session.launcherState);
	const stopPrompts = hasBuilder(session)
		? installAssistantPromptListener((prompt) => {
				session.intents.push(routePrompt(prompt, session.runs));
				session.panel.open();
			})
		: () => undefined;
	return () => {
		stopPrompts();
		unmountBar();
	};
}

function hasBuilder(session: AssistantSession): boolean {
	return session.modes.includes("builder");
}

function builderCommandActions(
	session: AssistantSession,
): Pick<AssistantCommandActions, "reviewApprovals" | "openChanges"> {
	if (!hasBuilder(session)) return {};
	return {
		reviewApprovals: () => {
			session.intents.push({ kind: "approvals" });
			session.panel.open();
		},
		openChanges: () => session.navigate(CHANGES_PATH),
	};
}

/**
 * The launcher and the palette's entries. The approvals, the Changes page and
 * the palette's assistant mode (a read-only Builder turn) join only for a
 * user who may run the Builder.
 */
function registerDashboardEntries(
	session: AssistantSession,
	i18n: ChatI18n,
): () => void {
	registerCommandPaletteSource(
		paletteSource(i18n.t, session.pendingApprovals, {
			ask: () => {
				session.intents.push({ kind: "focus" });
				session.panel.open();
			},
			startConversation: () => session.startConversation(),
			...builderCommandActions(session),
		}),
	);
	if (hasBuilder(session))
		registerCommandPaletteAssistant(
			paletteAssistant(i18n.t, session.currentPage),
		);
	return () => {
		unregisterCommandPaletteSource(COMMAND_PALETTE_SOURCE_ID);
		unregisterCommandPaletteAssistant(COMMAND_PALETTE_ASSISTANT_ID);
	};
}

/** The message that asks the sidecar to undo a change set. */
interface ChangeSetActionMessage extends TypedMessage {
	conversationId: string;
	changeSetId: string;
	action: "undo";
}

function installToasts(
	session: AssistantSession,
	i18n: ChatI18n,
	toaster: Toaster,
): () => void {
	return installAssistantNotifications({
		chat: session.chat,
		isPanelOpen: session.panel.isOpen,
		pendingApprovals: session.pendingApprovals,
		t: i18n.t,
		toast: (input) => void toaster.add(input),
		reviewApprovals: (conversationId) => {
			if (conversationId !== undefined)
				session.openConversation(conversationId);
			session.intents.push({ kind: "approvals" });
			session.panel.open();
		},
		undoChangeSet: (set) => {
			const undo: ChangeSetActionMessage = {
				type: "change_set_action",
				conversationId: set.conversationId,
				changeSetId: set.id,
				action: "undo",
			};
			session.chat.send(undo);
		},
		reviewChangeSet: (id) =>
			session.navigate(`${CHANGES_PATH}?set=${encodeURIComponent(id)}`),
	});
}

/**
 * The launcher and the palette entries join the dashboard only once the app is
 * mounted: the server renders neither, and anything added before hydration
 * would make the client's tree, and the ids its tooltips and menus draw,
 * differ from the server's. The panel itself is registered on the server too
 * (`side-panel.ts`).
 */
function registerOnceMounted(
	context: DmsAppContext,
	appMounted: Promise<void>,
	session: AssistantSession,
	i18n: ChatI18n,
): () => void {
	let stop: (() => void) | null = null;
	let isActive = true;
	void appMounted.then(() => {
		if (!isActive) return;
		context.runWithContext(() => {
			const stopEntries = registerDashboardEntries(session, i18n);
			const stopStrip = installStrip(context.vueApp, session);
			stop = () => {
				stopEntries();
				stopStrip();
			};
		});
	});
	return () => {
		isActive = false;
		context.runWithContext(() => stop?.());
	};
}

/** What the plugin provides the app before the assistant runs. */
export interface ProvidedAssistant {
	session: ShallowRef<AssistantSession | null>;
	onboarding: ShallowRef<ConnectController | null>;
	i18n: ChatI18n;
}

/**
 * The backend's status for a user without the Builder: the route is the
 * owner's, and what it counts (approvals, working chats) the conversation
 * lists the stream carries tell already.
 */
const unreadStatus: OpenAssistantStatusRead = () => ({
	data: ref<AssistantStatusPayload | null>(null),
	refresh: async () => undefined,
});

interface AssistantRuntime {
	session: AssistantSession;
	stops: Array<() => void>;
}

/**
 * Builds the tab's stream, the activity read of the backend's status, which
 * the application polls for as long as it runs while the interval says so, and
 * the session the panel and the pages share.
 */
function createRuntime(
	deps: DashboardDeps,
	controller: SidecarStatusController,
): AssistantRuntime {
	const modes: readonly AssistantMode[] = controller.getModes();
	const isHost = modes.includes("builder");
	const navigate = createNavigator({
		router: deps.router,
		devReload: deps.devReload,
		location: () => window.location.pathname,
	});
	const dispatchHostCommand = createHostCommandDispatcher({ navigate });
	const { client, chat } = createAssistantChannel({
		post: async (path, body) => {
			await deps.$authFetch(path, jsonPost(JSON.stringify(body)));
		},
		controller,
		dispatchHostCommand,
		isHost,
	});
	const panel: ChatPanelState = useSidePanel(SIDE_PANEL_ID);
	const holds = createStreamHolds();
	const sidecarStatus = followSidecarStatus(controller, client);
	const activity = createAssistantActivity({
		readStatus: isHost
			? (interval) =>
					useApiData<AssistantStatusPayload>(STATUS_PATH, {
						refreshInterval: interval,
						refreshOnPageRefresh: false,
					})
			: unreadStatus,
		chat: chat.transport,
		shouldPoll: () =>
			!panel.isOpen.value ||
			sidecarStatus.status.value !== SIDECAR_STATUS_CONNECTED,
	});
	const launcher = createLauncherState({
		isConnected: computed(
			() => sidecarStatus.status.value === SIDECAR_STATUS_CONNECTED,
		),
		working: activity.workingConversations,
		waiting: computed(
			() => activity.pendingApprovals.value + activity.pendingQuestions.value,
		),
		isPanelOpen: panel.isOpen,
	});
	const currentPage = ref<CurrentPage | null>(null);
	const analystActions = followAnalystActions(chat.transport);
	const assistantAccess = followAssistantAccess({
		read: async () => parseAssistantAccess(await deps.$authFetch(ACCESS_PATH)),
		chat: chat.transport,
		isPanelOpen: panel.isOpen,
	});
	const runs = createMockupRuns({
		chat: chat.transport,
		storage: () => window.sessionStorage,
		emit: dispatchMockupRun,
	});
	const session = createSession({
		api: createApi(deps.$authFetch),
		modes,
		restartBackend: async () => {
			await deps.$authFetch(RESTART_PATH, jsonPost("{}"));
		},
		controller,
		chat,
		panel,
		holds,
		status: sidecarStatus.status,
		activity,
		launcher,
		currentPage,
		canAct: analystActions.canAct,
		access: assistantAccess.access,
		navigate,
		runs,
	});
	const stops = [
		runs.stop,
		installToggleShortcut({ onToggle: panel.toggle }),
		followPanel({ panel, activity, holds }, client),
		installHostState(client, currentPage, isHost),
		analystActions.stop,
		assistantAccess.stop,
		installDashboardRefresh({
			chat: chat.transport,
			currentPath: () => deps.router.currentRoute.value.path,
			refreshPage: () => refreshPageBlocks(),
		}),
		sidecarStatus.stop,
		activity.stop,
		launcher.stop,
		client.stop,
	];
	return { session, stops };
}

/** What the plugin hands over once the first probe lets the user chat. */
export interface AssistantStart {
	context: DmsAppContext;
	appMounted: Promise<void>;
	provided: ProvidedAssistant;
	deps: DashboardDeps;
	controller: SidecarStatusController;
}

/** Starts the assistant in the tab, and returns what stops it. */
export function wireAssistant(start: AssistantStart): () => void {
	const { context, appMounted, provided, deps } = start;
	const runtime = createRuntime(deps, start.controller);
	const { session } = runtime;
	provided.session.value = session;
	const stops = [
		installMockupRunAnswers(session.runs),
		registerOnceMounted(context, appMounted, session, provided.i18n),
		...(hasBuilder(session)
			? [
					installToasts(session, provided.i18n, deps.toaster),
					installApprovalTitle({
						pendingApprovals: session.pendingApprovals,
						t: provided.i18n.t,
					}),
					startOnboarding({
						session,
						router: deps.router,
						provided: provided.onboarding,
						appMounted,
					}),
				]
			: []),
		...runtime.stops,
	];
	return () => {
		provided.session.value = null;
		stops.forEach((stop) => stop());
	};
}
