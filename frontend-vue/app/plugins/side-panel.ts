import { defineDmsPlugin, useHead } from "#dms/frontend-module";
import { watch } from "vue";
import { assistantSidePanel } from "../runtime/assistant-commands";
import { SIDECAR_INFO_KEY, SIDECAR_INFO_PATH } from "../runtime/constants";
import {
	isAssistantOff,
	isEmbedded,
	isPreviewFrame,
} from "../runtime/embedding";
import {
	type SidecarInfoPayload,
	showsAssistant,
} from "../runtime/sidecar-status";

const FRAME_SCRIPT_ID = "dms-assistant-frame";

/**
 * Gives the strip's room back in a dashboard drawn in a frame, which only the
 * browser can tell. It runs in `<head>`, so before the first paint.
 */
const FRAME_SCRIPT =
	'if (self !== top) document.documentElement.style.setProperty("--dms-side-rail-width", "0px");';

/**
 * The panel's place in the dashboard, registered on the server as well: a panel
 * left open renders docked at its width on the first paint, and a closed one
 * keeps the strip's room free, so neither moves the page as it mounts. The
 * server's render reads whether its user gets the assistant, without starting a
 * sleeping sidecar, and hands the answer to the browser with the page. The room
 * goes with the session, since another user may sign in without a reload. The
 * client plugin withdraws the panel where the first probe finds no assistant.
 * A `/dms-preview` frame and a dashboard with the assistant off get none. Any
 * other dashboard drawn in a frame gets none in the browser, which alone can
 * tell it is framed.
 */
export default defineDmsPlugin(() => {
	if (isPreviewFrame() || isAssistantOff() || isEmbedded(globalThis)) return;
	const { loggedIn } = useDmsUserSession();
	const isServerRead = import.meta.env.SSR && loggedIn.value;
	const info = useApiData<SidecarInfoPayload>(SIDECAR_INFO_PATH, {
		key: SIDECAR_INFO_KEY,
		query: { start: false },
		immediate: isServerRead,
		refreshOnPageRefresh: false,
	});
	function register(): void {
		registerSidePanel(assistantSidePanel(showsAssistant(info)));
	}
	register();
	if (!isServerRead) {
		watch(loggedIn, () => registerSidePanel(assistantSidePanel(false)));
		return;
	}
	watch(info.data, register, { flush: "sync" });
	useHead({ script: [{ id: FRAME_SCRIPT_ID, innerHTML: FRAME_SCRIPT }] });
});
