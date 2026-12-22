import type { InjectionKey, Ref, ShallowRef } from "vue";
import type { ChatApi } from "../chat/composables/useChangeSetActions";
import type { CurrentPage } from "../chat/types/conversation";
import type { AssistantMode } from "../chat/types/protocol";
import type { AssistantAccess } from "../chat/utils/access";
import type { ChatTransport } from "./chat-transport";
import type { LauncherState } from "./launcher-state";
import type { MockupRuns } from "./mockup-runs";
import type { PanelIntents } from "./panel-intents";
import type { SidecarStatus } from "./sidecar-status";

/**
 * Whether the assistant panel is open, and the ways to change it. The DMS owns
 * the state (`useSidePanel`): it remembers it in a cookie, renders the panel
 * docked next to the page, and the strip toggles it.
 */
export interface ChatPanelState {
	isOpen: Readonly<Ref<boolean>>;
	open: () => void;
	close: () => void;
	toggle: () => void;
}

/** The approval modes a conversation can be started in from outside the panel. */
export type ConversationStartMode = "plan" | "normal";

/** A saved prompt handed to the chat: its id, which the run is recorded under, and its text. */
interface SavedPromptLaunch {
	id: string;
	text: string;
}

/**
 * The tab's assistant, as the plugin that owns it hands it to the panel, the
 * command palette's answer and the workspace pages: the sidecar's
 * reachability, the chat's side of the tab's stream, the panel's state, and
 * ways to open it on a chat.
 */
export interface AssistantSession {
	status: Readonly<Ref<SidecarStatus>>;
	/**
	 * The assistant modes the signed-in user may run: Builder and Analyst for
	 * an owner in development, Analyst alone otherwise.
	 */
	modes: readonly AssistantMode[];
	chat: ChatTransport;
	panel: ChatPanelState;
	/**
	 * Opens a page of the dashboard once its site layout serves it, so a page the builder or the
	 * agent just wrote opens without a 404; navigations share the agent's queue.
	 */
	navigate: (path: string) => void;
	/** Opens the panel on that conversation. */
	openConversation: (conversationId: string) => void;
	/**
	 * Opens the panel on a new conversation, the composer optionally prefilled, and the
	 * conversation set to `mode` first when one is given.
	 */
	startConversation: (
		prompt?: string,
		mode?: ConversationStartMode,
		send?: boolean,
	) => void;
	/**
	 * Opens the panel on a new Analyst conversation with a saved prompt: sent at once when `send`
	 * is set (Run), else put in the composer (Use as draft).
	 */
	startSavedPrompt: (prompt: SavedPromptLaunch, send: boolean) => void;
	/**
	 * Keeps the tab's stream open while the panel is closed, until the returned
	 * function releases it: the command palette's answer streams through it.
	 */
	holdStream: () => () => void;
	/** Requests waiting for an answer, across every chat. */
	pendingApprovals: Readonly<Ref<number>>;
	/** What the strip shows of the assistant. */
	launcherState: Readonly<Ref<LauncherState>>;
	/** What the panel was asked to do and has not done yet. */
	intents: PanelIntents;
	/** The runs of the assistant on mockups that go on in this tab. */
	runs: MockupRuns;
	/** The page the dashboard shows. */
	currentPage: Readonly<Ref<CurrentPage | null>>;
	/** Whether the user's Analyst may propose dashboard actions they confirm. */
	canAct: Readonly<Ref<boolean>>;
	/** What the DMS says of the user's assistant access, `null` until it answers. */
	access: Readonly<Ref<AssistantAccess | null>>;
	/** The dashboard's authenticated requests, for the panel's own HTTP calls. */
	api: ChatApi;
	/** Why the sidecar last failed to start, when the backend knows. */
	lastError: Readonly<Ref<string | null>>;
	/** Asks the backend to restart the sidecar, then probes it again. */
	restart: () => Promise<void>;
}

/**
 * The tab's assistant session, provided from the start: `null` until the
 * sidecar answered its first probe, and for good when the assistant does not
 * run in this tab (a guest, a user the backend refuses, the sidecar disabled).
 */
export type AssistantSessionRef = Readonly<ShallowRef<AssistantSession | null>>;

export const ASSISTANT_SESSION_KEY: InjectionKey<AssistantSessionRef> = Symbol(
	"dms-assistant:assistant-session",
);
