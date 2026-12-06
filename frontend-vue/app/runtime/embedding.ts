import { useDmsRouter } from "#dms/frontend-module";
import { isPreviewPath } from "#dms-core/app/entries/utils/previewFrame";

/** The two windows that tell a framed page from a top one. */
interface WindowPlace {
	self: unknown;
	top: unknown;
}

/** Whether the dashboard is drawn inside another page's frame. */
export function isEmbedded(view: WindowPlace): boolean {
	return view.self !== view.top;
}

/**
 * Whether the page being rendered is a `/dms-preview` frame, on the server as
 * in the browser: the mockup viewer draws a dozen of them, and each would
 * otherwise draw the panel the cookie says is open, then withdraw it.
 */
export function isPreviewFrame(): boolean {
	return isPreviewPath(useDmsRouter().currentRoute.value.path);
}
