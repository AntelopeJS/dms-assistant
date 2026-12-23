import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import sidePanelPlugin from "../app/plugins/side-panel";
import { SIDE_PANEL_ID } from "../app/runtime/constants";
import { hostRoute } from "./support/dms-frontend-module";
import { pluginContext, siteLayoutOf } from "./support/plugin-context";

const PREVIEW_PATH = "/dms-preview";

let registerSidePanel: ReturnType<typeof vi.fn>;
let useApiData: ReturnType<typeof vi.fn>;

beforeEach(() => {
	registerSidePanel = vi.fn();
	useApiData = vi.fn(() => ({ data: ref(null), error: ref(null) }));
	vi.stubGlobal("registerSidePanel", registerSidePanel);
	vi.stubGlobal("useApiData", useApiData);
	vi.stubGlobal("useDmsUserSession", () => ({ loggedIn: ref(true) }));
	serveModules(["dms", "ai"]);
});

afterEach(() => {
	hostRoute.path = "/";
	vi.unstubAllGlobals();
});

function serveModules(ids: readonly string[]): void {
	vi.stubGlobal("useSiteLayout", () => siteLayoutOf(ids));
}

async function renderPage(path: string): Promise<void> {
	hostRoute.path = path;
	await sidePanelPlugin(pluginContext());
}

it("registers the panel on a dashboard page, also for a user who may not open the assistant's pages", async () => {
	await renderPage("/");
	expect(registerSidePanel).toHaveBeenCalledWith(
		expect.objectContaining({ id: SIDE_PANEL_ID }),
	);
});

it("registers no panel and reads nothing in a /dms-preview frame (fails when the server draws the panel from the cookie in every frame)", async () => {
	await renderPage(PREVIEW_PATH);
	expect(registerSidePanel).not.toHaveBeenCalled();
	expect(useApiData).not.toHaveBeenCalled();
});

it("registers no panel and reads nothing with the assistant off (fails when the server draws a panel the browser then removes)", async () => {
	serveModules(["dms"]);
	await renderPage("/");
	expect(registerSidePanel).not.toHaveBeenCalled();
	expect(useApiData).not.toHaveBeenCalled();
});
