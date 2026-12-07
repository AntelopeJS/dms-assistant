import { readonly, type Ref, ref, watch } from "vue";
import type { CurrentPage } from "../chat/types/conversation";
import type { AssistantActivity } from "./assistant-activity";
import type { ChatPanelState } from "./assistant-session";
import { type ChannelClient, createChannelClient } from "./channel-client";
import { type ChatTransportHub, createChatTransport } from "./chat-transport";
import {
	CHANNEL_IDLE_STOP_MS,
	CHANNEL_STATUS_RECONNECTING,
	HELLO_MESSAGE_TYPE,
	HOST_ROLE,
	PAGE_HIDE_EVENT,
	PAGE_SHOW_EVENT,
	SIDECAR_STATUS_CONNECTED,
	SIDECAR_STATUS_REVIVING,
	VISIBILITY_CHANGE_EVENT,
} from "./constants";
import {
	buildCurrentPageUpdate,
	installCurrentPageTracker,
} from "./current-page";
import { createFrameRouter } from "./frame-router";
import type { HostCommandDispatcher } from "./host-commands";
import { installNavigationCompleteEmitter } from "./navigation-complete";
import type { SidecarStatus, SidecarStatusController } from "./sidecar-status";
import type { StreamHolds } from "./stream-holds";
import type { OutgoingMessage, TypedMessage } from "./typed-message";

export interface ChannelDeps {
	/** Posts one message to the stream's messages route, authenticated as the dashboard is. */
	post: (path: string, body: OutgoingMessage) => Promise<void>;
	controller: SidecarStatusController;
	dispatchHostCommand: HostCommandDispatcher;
	/** The tab drives the Builder's browser: it says hello as the host. */
	isHost: boolean;
}

export interface AssistantChannel {
	client: ChannelClient;
	chat: ChatTransportHub;
}

/** What the dashboard says first on each connection, to be identified as the host. */
interface HostHelloMessage extends TypedMessage {
	role: string;
}

export function createAssistantChannel(deps: ChannelDeps): AssistantChannel {
	const chat = createChatTransport({
		send: (msg) => client.send(msg),
		reconnect: () => client.reconnectNow(),
		getStatus: () => client.getStatus(),
	});
	const client = createChannelClient({
		post: deps.post,
		onReady: () => {
			if (deps.isHost) {
				const hello: HostHelloMessage = {
					type: HELLO_MESSAGE_TYPE,
					role: HOST_ROLE,
				};
				client.send(hello);
				client.send(buildCurrentPageUpdate(window.location.href));
			}
			chat.announceReady();
		},
		onFrame: createFrameRouter({
			host: deps.dispatchHostCommand,
			chat: chat.deliver,
		}),
		onStatusChange: (status) => {
			chat.announceStatus(status);
			if (status === CHANNEL_STATUS_RECONNECTING)
				deps.controller.reportChannelDown();
		},
	});
	return { client, chat };
}

/** What keeps the tab's stream open. */
export interface StreamNeeds {
	panel: ChatPanelState;
	activity: Pick<AssistantActivity, "isBusy">;
	holds: StreamHolds;
}

/**
 * The stream is open while the panel is, while the tab shows a chat that
 * works or waits, so its events (and their toasts) still arrive, and while the
 * command palette streams an answer; otherwise it gives its connection back
 * shortly after. It closes at once when the page is hidden for a navigation: a
 * stream still in flight in the old page stalls the next page's document
 * request in Chrome. A page restored from the back-forward cache reopens it.
 */
export function followPanel(
	needs: StreamNeeds,
	client: ChannelClient,
): () => void {
	const { panel, activity, holds } = needs;
	let stopTimer: ReturnType<typeof setTimeout> | null = null;
	const clearStopTimer = (): void => {
		if (stopTimer !== null) clearTimeout(stopTimer);
		stopTimer = null;
	};
	const follow = (): void => {
		clearStopTimer();
		const isVisible = document.visibilityState === "visible";
		const isWanted =
			panel.isOpen.value || activity.isBusy.value || holds.isHeld.value;
		if (isVisible && isWanted) client.start();
		else stopTimer = setTimeout(() => client.stop(), CHANNEL_IDLE_STOP_MS);
	};
	const stopWatching = watch(
		[panel.isOpen, activity.isBusy, holds.isHeld],
		follow,
	);
	const release = (): void => {
		clearStopTimer();
		client.stop();
	};
	document.addEventListener(VISIBILITY_CHANGE_EVENT, follow);
	window.addEventListener(PAGE_HIDE_EVENT, release);
	window.addEventListener(PAGE_SHOW_EVENT, follow);
	follow();
	return () => {
		clearStopTimer();
		stopWatching();
		document.removeEventListener(VISIBILITY_CHANGE_EVENT, follow);
		window.removeEventListener(PAGE_HIDE_EVENT, release);
		window.removeEventListener(PAGE_SHOW_EVENT, follow);
	};
}

export interface FollowedSidecarStatus {
	status: Readonly<Ref<SidecarStatus>>;
	stop: () => void;
}

/**
 * Mirrors the sidecar's status. Only a sidecar coming back needs a fresh
 * stream: replacing the one that just opened would re-attach every chat and
 * replay its running turn.
 */
export function followSidecarStatus(
	controller: SidecarStatusController,
	client: ChannelClient,
): FollowedSidecarStatus {
	const status = ref<SidecarStatus>(controller.getStatus());
	const stop = controller.subscribe((next) => {
		if (
			next === SIDECAR_STATUS_CONNECTED &&
			status.value === SIDECAR_STATUS_REVIVING
		)
			client.reconnectNow();
		status.value = next;
	});
	return { status: readonly(status), stop };
}

/**
 * Follows the page the dashboard shows, for the composer's chip, and reports
 * it and its navigations to the sidecar while the stream is connected, when
 * the tab is the Builder's host.
 */
export function installHostState(
	client: ChannelClient,
	currentPage: Ref<CurrentPage | null>,
	isHost: boolean,
): () => void {
	const sendWhenConnected = (msg: OutgoingMessage): void => {
		if (!isHost || !client.isConnected()) return;
		client.send(msg);
	};
	const stopTracking = installCurrentPageTracker({
		send: (msg) => {
			currentPage.value = msg.currentPage;
			sendWhenConnected(msg);
		},
	});
	const stopNavigation = isHost
		? installNavigationCompleteEmitter({ send: sendWhenConnected })
		: () => undefined;
	return () => {
		stopTracking();
		stopNavigation();
	};
}
