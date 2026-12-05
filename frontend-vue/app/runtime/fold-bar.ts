import { type App, h, type Ref, render } from "vue";
import FoldBar from "../chat/components/FoldBar.vue";
import type { LauncherState } from "./launcher-state";
import type { ChatPanelState } from "./assistant-session";

/**
 * Draws the panel's strip on the page, outside the side panel the DMS owns,
 * with the app's context so it reaches its components and i18n. The strip stays
 * drawn while the panel is open. The strip sits first in the body at z-index 0,
 * so the DMS's overlay layer (menus, popovers, tooltips), which comes later in
 * the body, paints above it.
 */
export function mountFoldBar(
	app: App,
	panel: ChatPanelState,
	state: Readonly<Ref<LauncherState>>,
): () => void {
	const host = document.createElement("div");
	document.body.prepend(host);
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
