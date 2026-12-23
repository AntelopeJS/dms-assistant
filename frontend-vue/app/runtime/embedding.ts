import { useDmsRouter } from "#dms/frontend-module";
import { isPreviewPath } from "#dms-core/app/entries/utils/previewFrame";
import { ASSISTANT_MODULE_ID, NEW_MOCKUP_PAGE_PATH } from "./constants";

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

/** Whether the page being rendered is the DMS "New mockup" page, which draws the connect block. */
export function isNewMockupPage(): boolean {
	return useDmsRouter().currentRoute.value.path === NEW_MOCKUP_PAGE_PATH;
}

/**
 * Whether the page comes from a backend with the assistant off, on the server
 * as in the browser: it registers no `ai` module, and a signed-in user's site
 * layout names every module, the ones they may not open included. A guest's
 * names the public ones only, so it tells nothing.
 */
export function isAssistantOff(): boolean {
	if (!useDmsUserSession().loggedIn.value) return false;
	const modules = useSiteLayout().modules.value;
	return modules !== undefined && !Object.hasOwn(modules, ASSISTANT_MODULE_ID);
}
