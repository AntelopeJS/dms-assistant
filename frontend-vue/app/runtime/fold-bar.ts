import { type App, h, type Ref, render } from "vue";
import FoldBar from "../chat/components/FoldBar.vue";
import type { LauncherState } from "./launcher-state";
import type { ChatPanelState } from "./assistant-session";

const OVERLAYS_ID = "dms-overlays";

/**
 * Draws the panel's strip on the page, outside the side panel the DMS owns,
 * with the app's context so it reaches its components and i18n. The strip stays
 * drawn while the panel is open. The strip's host sits in the body right before
 * the DMS's overlay layer (menus, popovers, tooltips) and after the page, and
 * the strip is at z-index 0: it paints above the page and below the overlay
 * layer, which come before and after it in the body.
 */
export function mountFoldBar(
	app: App,
	panel: ChatPanelState,
	state: Readonly<Ref<LauncherState>>,
): () => void {
	const host = document.createElement("div");
	const overlays = document.getElementById(OVERLAYS_ID);
	if (overlays) overlays.before(host);
	else document.body.append(host);
	const bar = h(FoldBar, {
		isOpen: panel.isOpen,
		state,
		onToggle: panel.toggle,
	});
	bar.appContext = app._context;
	render(bar, host);
	return () => {
		render(null, host);
		host.remove();
	};
}
