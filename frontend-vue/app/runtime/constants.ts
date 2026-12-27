import { STRIP_WIDTH_PX } from "../chat/constants/strip";

/** The DMS module the backend registers its pages under: `MODULE_ID` of `src/constants/module.ts`. */
export const ASSISTANT_MODULE_ID = "ai";
export const SIDECAR_INFO_PATH = "/ai/sidecar-info";
/** The key the server's render and the browser both read the info under, so the browser finds the server's answer in the page. */
export const SIDECAR_INFO_KEY = "dms-assistant:sidecar-info";
/** Event stream to receive, POST to send: HTTP the DMS frontend server relays. */
export const CHANNEL_PATH = "/ai/channel";
export const CHANNEL_EVENTS_PATH = `${CHANNEL_PATH}/events`;
export const CHANNEL_MESSAGES_SEGMENT = "messages";
export const CHANNEL_EVENT_READY = "ready";
/** A sidecar frame: the stream's default event name. */
export const CHANNEL_EVENT_FRAME = "message";
/**
 * How long the stream outlives a closed panel or a hidden tab, so a quick
 * close and reopen does not reconnect, while a tab left in the background soon
 * gives back its one of the browser's six HTTP/1.1 connections to the dashboard.
 */
export const CHANNEL_IDLE_STOP_MS = 2_000;
export const VISIBILITY_CHANGE_EVENT = "visibilitychange";
export const PAGE_HIDE_EVENT = "pagehide";
export const PAGE_SHOW_EVENT = "pageshow";
export const EVENT_STREAM_TYPE = "text/event-stream";
export const JSON_CONTENT_TYPE = "application/json";
export const CHANNEL_RECONNECT_DELAYS_MS = [
	1000, 2000, 4000, 8000, 15000, 30000,
] as const;
/** Sidecar reachability, as seen by the host: the first probe is in flight. */
export const SIDECAR_STATUS_CONNECTING = "connecting";
/** Sidecar reachability, as seen by the host: the sidecar answers. */
export const SIDECAR_STATUS_CONNECTED = "connected";
/**
 * The self-healing state (idle-exited / crashed-respawning): the probe loop
 * revives the sidecar and the channels reconnect once it answers.
 */
export const SIDECAR_STATUS_REVIVING = "reviving";
/** Terminal: the crash budget is spent and only a reload brings the sidecar back. */
export const SIDECAR_STATUS_UNAVAILABLE = "unavailable";
/**
 * Re-probe cadence while reviving. Each probe also revives the daemon backend
 * side, so this doubles as the respawn heartbeat; capped so a genuinely stuck
 * sidecar is polled sparingly rather than hammered.
 */
export const SIDECAR_POLL_DELAYS_MS = [500, 1000, 2000, 4000, 8000] as const;

export const CHANNEL_STATUS_CONNECTING = "connecting";
export const CHANNEL_STATUS_CONNECTED = "connected";
export const CHANNEL_STATUS_DISCONNECTED = "disconnected";
export const CHANNEL_STATUS_RECONNECTING = "reconnecting";
export const HOST_ROLE = "host";
export const HELLO_MESSAGE_TYPE = "hello";
export const LOG_PREFIX = "[dms-assistant]";
export const HOST_STATE_UPDATE_TYPE = "host_state_update";
export const HOST_NAVIGATION_COMPLETE_TYPE = "host_navigation_complete";
export const HOST_PAGE_BLOCKS_TYPE = "host_page_blocks";
export const HOST_COMMAND_NAVIGATE_TYPE = "host_command_navigate";
/** Frames of the tab's stream meant for the dashboard; every other one is the chat's. */
export const HOST_COMMAND_TYPES: ReadonlySet<string> = new Set([
	HOST_COMMAND_NAVIGATE_TYPE,
]);
export const TOGGLE_SHORTCUT_KEY = "k";
export const MODAL_OPEN_SELECTOR = '[role="dialog"][aria-modal="true"]';

/** The DMS "New mockup" page, where the sign-in block and the database connect flow live. */
export const NEW_MOCKUP_PATH = "/mockups/new";
/** Where the DMS draws that page: {@link NEW_MOCKUP_PATH} redirects to it. */
export const NEW_MOCKUP_PAGE_PATH = "/studio/new";
export const CHAT_PANEL_COMPONENT_NAME = "DmsAssistantChatPanel";
/** The panel's id among the dashboard's docked side panels. */
export const SIDE_PANEL_ID = "dms-assistant:assistant";

/** The DOM id the DMS gives the element of the side panel `SIDE_PANEL_ID`. */
export const SIDE_PANEL_DOM_ID = `dms-side-panel-${SIDE_PANEL_ID}`;
/** The open panel's widths include the rail it carries on its left edge from 1024px. */
export const PANEL_DEFAULT_WIDTH_PX = 460 + STRIP_WIDTH_PX;
export const PANEL_MIN_WIDTH_PX = 360 + STRIP_WIDTH_PX;
/** Wide enough for a diff side by side; the DMS caps it at 60% of the window too. */
export const PANEL_MAX_WIDTH_PX = 820 + STRIP_WIDTH_PX;
export const COMMAND_PALETTE_ASSISTANT_ID = "dms-assistant:assistant";
export const PALETTE_ANSWER_COMPONENT_NAME = "DmsAssistantPaletteAnswer";
export const PALETTE_ASSISTANT_LABEL = "$dms_assistant.panel.palette.assistant";
export const PALETTE_ASSISTANT_PLACEHOLDER =
	"$dms_assistant.panel.palette.placeholder";
/**
 * The chat panel's header shows the same icon, which is what gets it into the
 * renderer's icon bundle.
 */
export const LAUNCHER_ICON = "i-ph-sparkle";
/**
 * How long a finished turn stays marked when the panel was already open to
 * see it end; with the panel closed the mark waits for it to open.
 */
export const LAUNCHER_FINISHED_HOLD_MS = 4_000;
export const LAUNCHER_LABEL_KEY = "dms_assistant.panel.launcher";
/** The panel landmark's name, as an i18n key the DMS resolves. */
export const PANEL_ARIA_LABEL = `$${LAUNCHER_LABEL_KEY}`;
export const COMMAND_PALETTE_SOURCE_ID = "dms-assistant";
export const COMMAND_PALETTE_ORDER = 60;
/** The backend's view of the sidecar: pending approvals, last start error. */
export const STATUS_PATH = "/ai/status";
export const ACCESS_PATH = "/ai/access";
export const RESTART_PATH = "/ai/sidecar/restart";
/** The sidecar's settings, as the backend relays them. */
export const SETTINGS_API_PATH = "/ai/settings";
/** The backend's change sets, which the Changes page reads and undoes through. */
export const CHANGES_API_PATH = "/ai/changes";
export const CHANGES_PATH = "/modules/ai/changes";
/** The module's Settings page, whose connect block draws the sign-in at any time. */
export const SETTINGS_PATH = "/modules/ai/settings";
/**
 * How often a closed panel re-reads the pending approvals, so a request that
 * arrives while no stream is open still gets its toast.
 */
export const STATUS_POLL_MS = 15_000;
/** How long the panel's toasts stay up. */
export const TOAST_DURATION_MS = 8_000;
