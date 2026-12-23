import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick, type Ref, ref } from "vue";
import sidePanelPlugin from "../app/plugins/side-panel";
import type { SidecarInfoPayload } from "../app/runtime/sidecar-status";
import { headInputs } from "./support/dms-frontend-module";
import { pluginContext, siteLayoutOf } from "./support/plugin-context";

const STRIP_WIDTH = 40;

/** A window the frame checks compare by identity alone. */
type FakeWindow = Record<string, never>;

interface PageLoad {
	side: "server" | "browser";
	loggedIn?: Ref<boolean>;
	/** What the page already carries of the server's read, in the browser. */
	served?: SidecarInfoPayload | null;
	window?: { self: FakeWindow; top: FakeWindow };
}

/**
 * Runs the plugin on one side of a page load. The panel the dashboard ends up
 * with is the last one registered.
 */
async function loadPage(load: PageLoad) {
	const { side, served = null } = load;
	const data = ref<SidecarInfoPayload | null>(served);
	const error = ref<unknown>(null);
	const reads: string[] = [];
	const registered: { railWidth?: number }[] = [];
	vi.stubEnv("SSR", side === "server");
	if (load.window !== undefined) {
		vi.stubGlobal("self", load.window.self);
		vi.stubGlobal("top", load.window.top);
	}
	vi.stubGlobal("useDmsUserSession", () => ({
		loggedIn: load.loggedIn ?? ref(true),
	}));
	vi.stubGlobal("useSiteLayout", () => siteLayoutOf(["dms", "ai"]));
	vi.stubGlobal(
		"useApiData",
		(
			path: string,
			options: { immediate?: boolean; query: { start: boolean } },
		) => {
			if (options.immediate !== false)
				reads.push(`${path}?start=${options.query.start}`);
			return { data, error };
		},
	);
	vi.stubGlobal("registerSidePanel", (panel: { railWidth?: number }) =>
		registered.push(panel),
	);
	await sidePanelPlugin(pluginContext());
	return {
		data,
		error,
		reads,
		isRegistered: () => registered.length > 0,
		room: () => registered.at(-1)?.railWidth ?? 0,
	};
}

afterEach(() => {
	headInputs.length = 0;
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

describe("the strip's room in the page the server renders", () => {
	it("is kept for a user the backend lets chat, owner or not (fails when the page narrows as the strip mounts)", async () => {
		const page = await loadPage({ side: "server" });
		expect(page.reads).toEqual(["/ai/sidecar-info?start=false"]);
		page.data.value = { isRunning: true, disabled: false, modes: ["analyst"] };
		expect(page.room()).toBe(STRIP_WIDTH);
	});

	it("is kept while the sidecar is asleep or has given up, since the strip shows all the same", async () => {
		const asleep = await loadPage({ side: "server" });
		asleep.data.value = { isRunning: false };
		expect(asleep.room()).toBe(STRIP_WIDTH);
		const givenUp = await loadPage({ side: "server" });
		givenUp.data.value = { hasGivenUp: true };
		expect(givenUp.room()).toBe(STRIP_WIDTH);
	});

	it("is not kept for a user the backend refuses (fails when the page widens as the panel is withdrawn)", async () => {
		const page = await loadPage({ side: "server" });
		page.error.value = { statusCode: 403 };
		expect(page.isRegistered()).toBe(true);
		expect(page.room()).toBe(0);
	});

	it("is not kept with the sidecar disabled", async () => {
		const page = await loadPage({ side: "server" });
		page.data.value = { disabled: true, modes: ["analyst"] };
		expect(page.room()).toBe(0);
	});

	it("is not kept for a guest, whom the server asks nothing about", async () => {
		const page = await loadPage({ side: "server", loggedIn: ref(false) });
		expect(page.reads).toEqual([]);
		expect(page.room()).toBe(0);
	});

	it("is given back in <head> by a dashboard drawn in a frame, and by no other", async () => {
		await loadPage({ side: "server" });
		const script = headInputs
			.flatMap((input) => input.script ?? [])
			.map(({ innerHTML }) => innerHTML)
			.join("\n");
		const top: FakeWindow = {};
		const roomIn = (self: FakeWindow): string => {
			const style = new Map([["--dms-side-rail-width", "40px"]]);
			const setProperty = (name: string, value: string) =>
				style.set(name, value);
			runInNewContext(script, {
				self,
				top,
				document: { documentElement: { style: { setProperty } } },
			});
			return style.get("--dms-side-rail-width") ?? "";
		};
		expect(roomIn({})).toBe("0px");
		expect(roomIn(top)).toBe("40px");
	});
});

describe("the strip's room as the browser takes the page over", () => {
	it("follows the answer the page carries, without asking again", async () => {
		const page = await loadPage({
			side: "browser",
			served: { isRunning: true },
		});
		expect(page.reads).toEqual([]);
		expect(page.room()).toBe(STRIP_WIDTH);
	});

	it("is given back when the session ends, since another user may sign in without a reload", async () => {
		const loggedIn = ref(true);
		const page = await loadPage({
			side: "browser",
			loggedIn,
			served: { isRunning: true },
		});
		loggedIn.value = false;
		await nextTick();
		expect(page.isRegistered()).toBe(true);
		expect(page.room()).toBe(0);
	});

	it("is never kept in a dashboard drawn in a frame, which gets no panel", async () => {
		const page = await loadPage({
			side: "browser",
			served: { isRunning: true },
			window: { self: {}, top: {} },
		});
		expect(page.isRegistered()).toBe(false);
	});
});
