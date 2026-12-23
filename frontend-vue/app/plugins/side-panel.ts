import { defineDmsPlugin } from "#dms/frontend-module";
import { assistantSidePanel } from "../runtime/assistant-commands";
import { isAssistantOff, isPreviewFrame } from "../runtime/embedding";

/**
 * The panel's place in the dashboard, registered on the server as well: a
 * panel left open renders docked at its width on the first paint, without the
 * page jumping. The client plugin withdraws it where the first probe finds no
 * assistant (a user the backend refuses, the sidecar disabled). A
 * `/dms-preview` frame and a dashboard with the assistant off get none.
 */
export default defineDmsPlugin(() => {
	if (isPreviewFrame() || isAssistantOff()) return;
	registerSidePanel(assistantSidePanel());
});
