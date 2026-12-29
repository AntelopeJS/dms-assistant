/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	type App,
	type Component,
	createCommentVNode,
	createSSRApp,
	defineComponent,
	h,
	inject,
	ref,
} from "vue";
import { renderToString } from "vue/server-renderer";
import type { DmsPluginSetup } from "#dms/frontend-module";
import frontendModule from "../dms.frontend";
import type { OnboardingState } from "../app/onboarding/contract";
import type { SidecarInfoPayload } from "../app/runtime/sidecar-status";
import { hostRoute } from "./support/dms-frontend-module";
import { CLAUDE_LOGIN, onboardingState } from "./support/onboarding";
import { pluginContext, siteLayoutOf } from "./support/plugin-context";
import { PANEL_STUBS } from "./support/stubs";

const BLOCK = "[data-connect-assistant]";

/** What the DMS page draws of the assistant, through the keys it injects. */
const NewMockupPage = defineComponent(() => {
	const signIn = inject<Component | null>(
		Symbol.for("dms-assistant:sign-in-block"),
		null,
	);
	const actions = inject<{ isAvailable: boolean } | null>(
		Symbol.for("dms-assistant:assistant-actions"),
		null,
	);
	return () =>
		h("main", [
			h("div", [signIn ? h(signIn) : createCommentVNode()]),
			h(
				"p",
				actions?.isAvailable ? "The DMS assistant" : "Your own coding agent",
			),
		]);
});

let apps: App[] = [];
let warnings: string[] = [];

beforeEach(() => {
	hostRoute.path = "/studio/new";
	const keep = (...parts: unknown[]) => {
		warnings.push(parts.map(String).join(" "));
	};
	vi.spyOn(console, "warn").mockImplementation(keep);
	vi.spyOn(console, "error").mockImplementation(keep);
});

afterEach(() => {
	apps.forEach((app) => app.unmount());
	apps = [];
	warnings = [];
	hostRoute.path = "/";
	document.body.innerHTML = "";
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

/** The backend's answer: the providers by name, as the sidecar sends them. */
function wireState(state: OnboardingState) {
	const providers = state.providers.map(
		({ name, ...status }) => [name, status] as const,
	);
	return { ...state, providers: Object.fromEntries(providers) };
}

interface PageLoad {
	/** What the server's read answers; null when the sidecar sleeps or refuses. */
	onboarding: ReturnType<typeof wireState> | null;
	/** The browser's first probe of the sidecar; unanswered by default. */
	info?: SidecarInfoPayload;
}

/** The page's app on one side, once the plugins that side runs are through. */
async function startApp(side: "server" | "browser", load: PageLoad) {
	const app = createSSRApp(NewMockupPage);
	Object.entries(PANEL_STUBS).forEach(([name, stub]) =>
		app.component(
			name,
			stub === true || stub === false ? { render: () => h("i") } : stub,
		),
	);
	const isServer = side === "server";
	const reads: string[] = [];
	vi.stubEnv("SSR", isServer);
	vi.stubGlobal("useDmsUserSession", () => ({ loggedIn: ref(true) }));
	vi.stubGlobal("useSiteLayout", () => siteLayoutOf(["dms", "ai"]));
	vi.stubGlobal("registerSidePanel", vi.fn());
	vi.stubGlobal("unregisterSidePanel", vi.fn());
	vi.stubGlobal("useToast", () => ({ add: vi.fn() }));
	vi.stubGlobal("useDevReload", () => ({ awaitRoute: vi.fn() }));
	vi.stubGlobal("useAuthFetch", () => ({
		$authFetch: async (path: string) => {
			reads.push(path);
			return load.onboarding;
		},
	}));
	vi.stubGlobal(
		"useApiData",
		(path: string, options: { immediate?: boolean }) => {
			if (options.immediate !== false) reads.push(path);
			const isOnboarding = path === "/ai/onboarding";
			const answer = isOnboarding ? load.onboarding : (load.info ?? null);
			return {
				data: ref(answer),
				error: ref(null),
				pending: ref(false),
				execute: () => new Promise<void>(() => undefined),
				refresh: async () => undefined,
			};
		},
	);
	const plugins: DmsPluginSetup[] = [];
	const ignore = () => undefined;
	await frontendModule.setup({
		options: { public: {} },
		registerComponent: ignore,
		registerPage: ignore,
		registerDynamicPage: ignore,
		registerLayout: ignore,
		registerErrorPage: ignore,
		registerAppWrapper: ignore,
		registerPlugin: (setup, options) => {
			if (!isServer || options?.clientOnly !== true) plugins.push(setup);
		},
		registerMiddleware: ignore,
		registerAccessRedirect: ignore,
		provide: ignore,
		use: ignore,
	});
	const mounted: (() => void | Promise<void>)[] = [];
	const context = {
		...pluginContext(),
		vueApp: app,
		hook: (_name: "app:mounted", callback: () => void | Promise<void>) => {
			mounted.push(callback);
		},
	};
	for (const plugin of plugins) await plugin(context);
	return { app, reads, mounted };
}

/** Draws the page on the server, then has a browser hydrate it with the same answers. */
async function loadPage(load: PageLoad) {
	const server = await startApp("server", load);
	const html = await renderToString(server.app);
	document.body.innerHTML = `<div id="app">${html}</div>`;
	const browser = await startApp("browser", load);
	apps.push(browser.app);
	browser.app.mount("#app");
	for (const callback of browser.mounted) await callback();
	return {
		html,
		serverReads: server.reads,
		blocks: () => document.querySelectorAll(BLOCK).length,
		text: () => document.body.textContent,
		mismatches: () => warnings.filter((text) => /hydrat/i.test(text)),
	};
}

describe("the New mockup page the server draws and the browser hydrates", () => {
	it("shows an owner with no sign-in the connect block from the first paint, and hydrates it in place (fails when the browser draws the block the server left out)", async () => {
		const page = await loadPage({ onboarding: wireState(onboardingState()) });
		expect(page.serverReads).toContain("/ai/onboarding");
		expect(page.html).toContain("data-connect-assistant");
		expect(page.html).toContain("Your own coding agent");
		expect(page.blocks()).toBe(1);
		await vi.waitFor(() =>
			expect(document.querySelector(`${BLOCK} input`)).not.toBeNull(),
		);
		await flushPromises();
		expect(page.blocks()).toBe(1);
		expect(page.mismatches()).toEqual([]);
	});

	it("shows a signed-in owner the assistant from the first paint, and never the block (fails when only the browser knows that the sign-in works)", async () => {
		const page = await loadPage({
			onboarding: wireState(onboardingState({ claude: CLAUDE_LOGIN })),
		});
		expect(page.html).not.toContain("data-connect-assistant");
		expect(page.html).toContain("The DMS assistant");
		await flushPromises();
		expect(page.blocks()).toBe(0);
		expect(page.text()).toContain("The DMS assistant");
		expect(page.mismatches()).toEqual([]);
	});

	it("hydrates a page whose server got no answer, with no block and no assistant", async () => {
		const page = await loadPage({ onboarding: null });
		await flushPromises();
		expect(page.blocks()).toBe(0);
		expect(page.text()).toContain("Your own coding agent");
		expect(page.mismatches()).toEqual([]);
	});

	it("takes the block back when the assistant does not start in the tab (fails when a dead block stays)", async () => {
		const page = await loadPage({
			onboarding: wireState(onboardingState()),
			info: { disabled: true },
		});
		expect(page.html).toContain("data-connect-assistant");
		await vi.waitFor(() => expect(page.blocks()).toBe(0));
		expect(page.mismatches()).toEqual([]);
	});

	it("reads nothing on the server for another page", async () => {
		hostRoute.path = "/home";
		const { reads } = await startApp("server", {
			onboarding: wireState(onboardingState()),
		});
		expect(reads).not.toContain("/ai/onboarding");
	});
});
