import { afterEach, expect, it, vi } from "vitest";
import { nextTick, ref, type Ref } from "vue";
import { assistantPlugin } from "../app/plugins/assistant";
import type { SidecarInfoRead } from "../app/runtime/sidecar-status";
import { hostRoute } from "./support/dms-frontend-module";
import { pluginContext, siteLayoutOf } from "./support/plugin-context";

interface PluginHarness {
	useAuthFetch: ReturnType<typeof vi.fn>;
	unregisterSidePanel: ReturnType<typeof vi.fn>;
	wireAssistant: ReturnType<typeof vi.fn>;
	run: () => void | Promise<void>;
}

/** A first probe reporting a disabled sidecar stops the startup right after the authenticated fetch, which is all these tests need to observe. */
function disabledSidecarRead() {
	return {
		data: ref({ disabled: true }),
		error: ref(null),
		pending: ref(false),
		execute: async () => undefined,
		refresh: async () => undefined,
	};
}

/** A first probe that answers a running sidecar once `answer` is called. */
function heldSidecarRead() {
	let answer = (): void => undefined;
	const answered = new Promise<void>((resolve) => {
		answer = resolve;
	});
	return {
		answer: () => answer(),
		read: () => ({
			data: ref({ isRunning: true }),
			error: ref(null),
			pending: ref(false),
			execute: () => answered,
			refresh: async () => undefined,
		}),
	};
}

function loadPlugin(
	loggedIn: Ref<boolean>,
	sidecarRead: () => SidecarInfoRead = disabledSidecarRead,
	moduleIds: readonly string[] = ["dms", "ai"],
	wiringLoaded: Promise<void> = Promise.resolve(),
): PluginHarness {
	const wireAssistant = vi.fn(() => () => undefined);
	const plugin = assistantPlugin(async () => {
		await wiringLoaded;
		return { wireAssistant };
	});
	const useAuthFetch = vi.fn(() => ({ $authFetch: vi.fn() }));
	const unregisterSidePanel = vi.fn();
	vi.stubEnv("SSR", false);
	vi.stubGlobal("useDmsUserSession", () => ({ loggedIn }));
	vi.stubGlobal("useSiteLayout", () => siteLayoutOf(moduleIds));
	vi.stubGlobal("useAuthFetch", useAuthFetch);
	vi.stubGlobal("useToast", () => ({ add: vi.fn() }));
	vi.stubGlobal("useDevReload", () => ({ awaitRoute: vi.fn() }));
	vi.stubGlobal("useApiData", sidecarRead);
	vi.stubGlobal("unregisterSidePanel", unregisterSidePanel);
	return {
		useAuthFetch,
		unregisterSidePanel,
		wireAssistant,
		run: () => plugin(pluginContext()),
	};
}

afterEach(() => {
	hostRoute.path = "/";
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

it("does not invoke authenticated fetching or inject the assistant for a guest", async () => {
	const harness = loadPlugin(ref(false));
	await harness.run();
	expect(harness.useAuthFetch).not.toHaveBeenCalled();
});

it("starts the assistant when a guest signs in without reloading the page", async () => {
	const loggedIn = ref(false);
	const harness = loadPlugin(loggedIn);
	await harness.run();
	expect(harness.useAuthFetch).not.toHaveBeenCalled();

	loggedIn.value = true;
	await nextTick();
	expect(harness.useAuthFetch).toHaveBeenCalledTimes(1);
});

it("withdraws the docked panel when the first probe finds no assistant", async () => {
	const harness = loadPlugin(ref(true));
	await harness.run();
	await vi.waitFor(() =>
		expect(harness.unregisterSidePanel).toHaveBeenCalledWith(
			"dms-assistant:assistant",
		),
	);
});

it("asks nothing when the signed-in user's site layout names no assistant (fails when every page load ends in a 404)", async () => {
	const probe = vi.fn(disabledSidecarRead);
	const harness = loadPlugin(ref(true), probe, ["dms"]);
	await harness.run();
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(probe).not.toHaveBeenCalled();
});

it("asks once a guest signs in, whose layout named the public modules only (fails when the assistant stays hidden until a reload)", async () => {
	const loggedIn = ref(false);
	const probe = vi.fn(disabledSidecarRead);
	const harness = loadPlugin(loggedIn, probe, []);
	await harness.run();
	loggedIn.value = true;
	await nextTick();
	expect(probe).toHaveBeenCalledTimes(1);
});

it("asks when the site layout is not loaded yet (fails when an unknown layout reads as no assistant)", async () => {
	const probe = vi.fn(disabledSidecarRead);
	const harness = loadPlugin(ref(true), probe);
	vi.stubGlobal("useSiteLayout", () => ({ modules: ref(undefined) }));
	await harness.run();
	expect(probe).toHaveBeenCalledTimes(1);
});

it("wires nothing and keeps the docked panel when the session ends during the first probe", async () => {
	const loggedIn = ref(true);
	const probe = heldSidecarRead();
	const harness = loadPlugin(loggedIn, probe.read);
	await harness.run();
	expect(harness.useAuthFetch).toHaveBeenCalledTimes(1);

	loggedIn.value = false;
	await nextTick();
	probe.answer();
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(harness.wireAssistant).not.toHaveBeenCalled();
	expect(harness.unregisterSidePanel).not.toHaveBeenCalled();
});

it("stops polling at once and wires nothing when the session ends while the assistant's code loads (fails when that load outlives the session)", async () => {
	let finishLoad = (): void => undefined;
	const loaded = new Promise<void>((resolve) => {
		finishLoad = resolve;
	});
	const pending = ref(true);
	const probe = {
		...disabledSidecarRead(),
		data: ref({ isRunning: false }),
		pending,
		execute: async () => {
			pending.value = false;
		},
	};
	const loggedIn = ref(true);
	const harness = loadPlugin(loggedIn, () => probe, ["ai"], loaded);
	const useApiData = vi.fn(
		(_path: string, _options: { refreshInterval: Ref<number> }) => probe,
	);
	vi.stubGlobal("useApiData", useApiData);
	await harness.run();
	const pollInterval = () =>
		useApiData.mock.calls[0]?.[1].refreshInterval.value;
	expect(pollInterval()).toBeGreaterThan(0);

	loggedIn.value = false;
	await nextTick();
	expect(pollInterval()).toBe(0);
	finishLoad();
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(harness.wireAssistant).not.toHaveBeenCalled();
	expect(harness.unregisterSidePanel).not.toHaveBeenCalled();
});

it("withdraws the docked panel when the assistant's code does not load (fails when the panel then waits for an assistant that never starts)", async () => {
	const probe = heldSidecarRead();
	probe.answer();
	const harness = loadPlugin(
		ref(true),
		probe.read,
		["ai"],
		Promise.reject(new Error("Failed to fetch")),
	);
	await harness.run();
	await vi.waitFor(() =>
		expect(harness.unregisterSidePanel).toHaveBeenCalledWith(
			"dms-assistant:assistant",
		),
	);
});

it("probes nothing and touches no panel in a /dms-preview frame (fails when each frame of the mockup viewer asks the sidecar)", async () => {
	hostRoute.path = "/dms-preview";
	const probe = vi.fn(disabledSidecarRead);
	const harness = loadPlugin(ref(true), probe);
	await harness.run();
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(probe).not.toHaveBeenCalled();
	expect(harness.useAuthFetch).not.toHaveBeenCalled();
	expect(harness.unregisterSidePanel).not.toHaveBeenCalled();
});
