import { router } from "@inertiajs/vue3";
import { pageTitle } from "./approval-title";
import { HOST_STATE_UPDATE_TYPE } from "./constants";
import type { TypedMessage } from "./typed-message";

type CurrentPagePayload = {
	path: string;
	title?: string;
};

interface HostStateUpdateMessage extends TypedMessage {
	type: typeof HOST_STATE_UPDATE_TYPE;
	currentPage: CurrentPagePayload;
}

interface InstallCurrentPageTrackerOptions {
	send: (msg: HostStateUpdateMessage) => void;
}

const TITLE_OBSERVER_OPTIONS: NonNullable<
	Parameters<MutationObserver["observe"]>[1]
> = {
	subtree: true,
	childList: true,
	characterData: true,
};

/** The mockup viewer's title in its top bar, which names the mockup on screen where the document's title says "Mockup". */
const MOCKUP_TITLE_SELECTOR = "[data-dms-mockup-title]";

/** The mockup's title on screen: its text, or the value of the input that replaces the text while it is renamed. */
function readMockupTitle(): string | undefined {
	const heading = document.querySelector(MOCKUP_TITLE_SELECTOR);
	const input = heading?.querySelector("input");
	return (input ? input.value : heading?.textContent)?.trim();
}

function readTitle(): string | undefined {
	const title = readMockupTitle() || pageTitle().trim();
	return title === "" ? undefined : title;
}

function buildCurrentPage(url: string): CurrentPagePayload {
	const path = new URL(url, window.location.origin).pathname;
	const title = readTitle();
	return title === undefined ? { path } : { path, title };
}

/** The state update announcing the page at `url`, titled after the document. */
export function buildCurrentPageUpdate(url: string): HostStateUpdateMessage {
	return { type: HOST_STATE_UPDATE_TYPE, currentPage: buildCurrentPage(url) };
}

/**
 * Reports the displayed page on every Inertia navigation, and again whenever
 * the document title changes after the page has rendered.
 */
export function installCurrentPageTracker(
	options: InstallCurrentPageTrackerOptions,
): () => void {
	let currentUrl = window.location.href;
	let sentTitle = readTitle();
	const push = (): void => {
		sentTitle = readTitle();
		options.send(buildCurrentPageUpdate(currentUrl));
	};
	const stopNavigation = router.on("navigate", (event) => {
		currentUrl = event.detail.page.url;
		push();
	});
	const titleObserver = new MutationObserver(() => {
		if (readTitle() !== sentTitle) push();
	});
	titleObserver.observe(document.head, TITLE_OBSERVER_OPTIONS);
	titleObserver.observe(document.body, TITLE_OBSERVER_OPTIONS);
	push();
	return () => {
		stopNavigation();
		titleObserver.disconnect();
	};
}
