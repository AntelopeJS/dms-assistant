import { afterEach, beforeEach, expect, it, vi } from "vitest";
import sidePanelPlugin from "../app/plugins/side-panel";
import { SIDE_PANEL_ID } from "../app/runtime/constants";
import { hostRoute } from "./support/dms-frontend-module";
import { pluginContext } from "./support/plugin-context";

const PREVIEW_PATH = "/dms-preview";

let registerSidePanel: ReturnType<typeof vi.fn>;

beforeEach(() => {
	registerSidePanel = vi.fn();
	vi.stubGlobal("registerSidePanel", registerSidePanel);
});

afterEach(() => {
	hostRoute.path = "/";
	vi.unstubAllGlobals();
});

async function renderPage(path: string): Promise<void> {
	hostRoute.path = path;
	await sidePanelPlugin(pluginContext());
}

it("registers the panel on a dashboard page", async () => {
	await renderPage("/");
	expect(registerSidePanel).toHaveBeenCalledWith(
		expect.objectContaining({ id: SIDE_PANEL_ID }),
	);
});

it("registers no panel in a /dms-preview frame (fails when the server draws the panel from the cookie in every frame)", async () => {
	await renderPage(PREVIEW_PATH);
	expect(registerSidePanel).not.toHaveBeenCalled();
});
