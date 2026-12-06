import { defineDmsPlugin } from "#dms/frontend-module";
import { assistantSidePanel } from "../runtime/assistant-commands";
import { isPreviewFrame } from "../runtime/embedding";

/**
 * The panel's place in the dashboard, registered on the server as well: a
 * panel left open renders docked at its width on the first paint, without the
 * page jumping. The client plugin withdraws it where the assistant does not
 * run (no dms-assistant backend, a user the backend refuses, the sidecar
 * disabled). A `/dms-preview` frame gets none: the assistant does not run there.
 */
export default defineDmsPlugin(() => {
	if (isPreviewFrame()) return;
	registerSidePanel(assistantSidePanel());
});
