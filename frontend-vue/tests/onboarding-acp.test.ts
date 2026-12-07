/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { createOnboardingApi } from "../app/onboarding/api";
import type { OnboardingState } from "../app/onboarding/contract";
import { firstFlow, transition, workingLogin } from "../app/onboarding/flow";
import OnboardingAcp from "../app/views/onboarding/OnboardingAcp.vue";
import OnboardingAi from "../app/views/onboarding/OnboardingAi.vue";
import OnboardingConnected from "../app/views/onboarding/OnboardingConnected.vue";
import {
	acpStatus,
	CLAUDE_LOGIN,
	createOnboardingHarness,
	NATIVE_STATUSES,
	ONBOARDING_STUBS,
	type OnboardingHarness,
	onboardingState,
	UNCHECKED,
} from "./support/onboarding";

/** Made-up ACP agents: the dashboard never names a real one. */
const ZETA = acpStatus("zeta");
const OMEGA = acpStatus("omega", {
	available: false,
	code: "acp_cli_missing",
	reason: "Install @acme/omega-cli to enable omega Agent.",
});
const ZETA_SIGNED_IN = {
	status: "signed-in",
	source: "agent-cli",
} as const;

function withAgents(
	logins: OnboardingState["logins"] = {},
	overrides: Partial<OnboardingState> = {},
): OnboardingState {
	return onboardingState(
		{ zeta: UNCHECKED, omega: UNCHECKED, ...logins },
		{ providers: [...NATIVE_STATUSES, ZETA, OMEGA], ...overrides },
	);
}

describe("the onboarding state an ACP-aware sidecar sends", () => {
	const WIRE = {
		bootId: "boot-1",
		provider: "claude",
		providers: {
			claude: { available: true, label: "Anthropic (Claude)", tier: "native" },
			codex: { available: true, label: "OpenAI (Codex)", tier: "native" },
			zeta: {
				available: true,
				label: "zeta Agent",
				tier: "acp",
				signInCommand: "zeta-cli login",
				npmPackage: "@acme/zeta-cli",
			},
		},
		logins: {
			claude: { status: "signed-out" },
			codex: { status: "signed-out" },
			zeta: { status: "unchecked" },
		},
	};

	it("keeps the sidecar's provider order, the unchecked login and the agent's hints (fails a parser that keeps only Claude and Codex)", async () => {
		const api = createOnboardingApi({
			get: async () => WIRE,
			post: async () => undefined,
		});
		const state = await api.readState();
		expect(state.providers.map(({ name }) => name)).toEqual([
			"claude",
			"codex",
			"zeta",
		]);
		expect(state.providers[2]).toMatchObject({
			tier: "acp",
			signInCommand: "zeta-cli login",
			npmPackage: "@acme/zeta-cli",
		});
		expect(state.logins.zeta).toEqual({ status: "unchecked" });
	});

	it("reads an older sidecar's two logins and no providers as Claude and Codex alone", async () => {
		const api = createOnboardingApi({
			get: async () => ({
				bootId: "boot-1",
				provider: "codex",
				logins: {
					claude: { status: "signed-out" },
					codex: { status: "signed-out" },
				},
			}),
			post: async () => undefined,
		});
		const state = await api.readState();
		expect(state.providers.map(({ name }) => name)).toEqual([
			"claude",
			"codex",
		]);
		expect(Object.keys(state.logins)).toEqual(["claude", "codex"]);
	});

	it("leaves out the login of an agent that has another shape, which then reads as unchecked", async () => {
		const api = createOnboardingApi({
			get: async () => ({
				...WIRE,
				logins: { ...WIRE.logins, zeta: { status: "weird" } },
			}),
			post: async () => undefined,
		});
		const state = await api.readState();
		expect(Object.hasOwn(state.logins, "zeta")).toBe(false);
	});

	it("posts the check to the ACP check route with the agent's name, and reads the answered state", async () => {
		const posts: Array<[string, unknown]> = [];
		const api = createOnboardingApi({
			get: async () => WIRE,
			post: async (path, body) => {
				posts.push([path, body]);
				return {
					...WIRE,
					logins: {
						...WIRE.logins,
						zeta: { status: "signed-in", source: "agent-cli" },
					},
				};
			},
		});
		const state = await api.checkAcp("zeta");
		expect(posts).toEqual([["/ai/onboarding/acp-check", { provider: "zeta" }]]);
		expect(state.logins.zeta).toEqual(ZETA_SIGNED_IN);
	});
});

describe("the flow around an ACP agent", () => {
	it("treats a signed-out agent as not signed in: the popup opens on the welcome (fails a flow that reads signed-out as working)", () => {
		const state = withAgents(
			{ zeta: { status: "signed-out" } },
			{ provider: "zeta" },
		);
		expect(workingLogin(state)).toBeNull();
		const flow = firstFlow({
			state,
			hasContent: false,
			canConnectDatabase: true,
			step: null,
		});
		expect(flow.view).toEqual({ kind: "welcome" });
	});

	it("treats an unchecked agent as not signed in unless it is the assistant's own: the popup opens on the welcome (fails a flow that offers an unchecked agent as the login found)", () => {
		const state = withAgents({}, { provider: "claude" });
		expect(workingLogin(state)).toBeNull();
		const flow = firstFlow({
			state,
			hasContent: false,
			canConnectDatabase: true,
			step: null,
		});
		expect(flow.view).toEqual({ kind: "welcome" });
	});

	it("finds a signed-in agent as the working login when the assistant's own provider is not signed in", () => {
		const state = withAgents({ zeta: ZETA_SIGNED_IN });
		expect(workingLogin(state)).toBe("zeta");
		const flow = firstFlow({
			state,
			hasContent: false,
			canConnectDatabase: true,
			step: null,
		});
		expect(flow.view).toEqual({ kind: "ready", provider: "zeta" });
	});

	it("opens the one generic ACP view to sign in to any agent, and Back returns to the AI step", () => {
		const start = firstFlow({
			state: withAgents(),
			hasContent: false,
			canConnectDatabase: true,
			step: null,
		});
		const ai = transition(start, { type: "get-started" });
		const chosen = transition(ai, { type: "choose", provider: "zeta" });
		const signIn = transition(chosen, { type: "sign-in", provider: "zeta" });
		expect(signIn.view).toEqual({ kind: "acp", provider: "zeta" });
		expect(transition(signIn, { type: "back" }).view).toEqual({
			kind: "ai",
			choice: "zeta",
		});
		const other = transition(ai, { type: "sign-in", provider: "omega" });
		expect(other.view).toEqual({ kind: "acp", provider: "omega" });
	});

	it("keeps Claude and Codex on their own views", () => {
		const start = firstFlow({
			state: withAgents(),
			hasContent: false,
			canConnectDatabase: true,
			step: null,
		});
		expect(
			transition(start, { type: "sign-in", provider: "claude" }).view,
		).toEqual({
			kind: "claude",
		});
		expect(
			transition(start, { type: "sign-in", provider: "codex" }).view,
		).toEqual({
			kind: "codex",
			mode: "idle",
		});
	});
});

describe("checking an ACP agent from the controller", () => {
	let harness: OnboardingHarness;

	afterEach(() => harness.controller.stop());

	async function openOnTheAgent(
		state: OnboardingState,
		name = "zeta",
	): Promise<void> {
		harness = createOnboardingHarness({ state });
		await harness.controller.load();
		harness.controller.send({ type: "get-started" });
		harness.controller.send({ type: "sign-in", provider: name });
	}

	it("goes unchecked → check → signed in, making the agent the assistant's and landing on connected (fails a controller that stays on the sign-in view)", async () => {
		await openOnTheAgent(withAgents());
		harness.api.checkAcp.mockResolvedValueOnce(
			withAgents({ zeta: ZETA_SIGNED_IN }),
		);
		const isSignedIn = await harness.controller.checkAcp("zeta");
		expect(isSignedIn).toBe(true);
		expect(harness.api.checkAcp).toHaveBeenCalledExactlyOnceWith("zeta");
		expect(harness.api.setProvider).toHaveBeenCalledExactlyOnceWith("zeta");
		expect(harness.controller.flow.value.view).toEqual({
			kind: "connected",
			provider: "zeta",
		});
	});

	it("stays on the sign-in view and says not yet while the agent is still signed out", async () => {
		await openOnTheAgent(withAgents());
		harness.api.checkAcp.mockResolvedValueOnce(
			withAgents({ zeta: { status: "signed-out" } }),
		);
		expect(await harness.controller.checkAcp("zeta")).toBe(false);
		expect(harness.api.setProvider).not.toHaveBeenCalled();
		expect(harness.controller.flow.value.view).toEqual({
			kind: "acp",
			provider: "zeta",
		});
	});

	it("reports a check that fails and stays where it is", async () => {
		await openOnTheAgent(withAgents());
		harness.api.checkAcp.mockRejectedValueOnce(new Error("sidecar down"));
		expect(await harness.controller.checkAcp("zeta")).toBe(false);
		expect(harness.controller.problem.value).toBe("sidecar down");
		expect(harness.controller.flow.value.view.kind).toBe("acp");
	});
});

let harness: OnboardingHarness;
let wrapper: VueWrapper;

function unmountView(): void {
	wrapper.unmount();
	harness.controller.stop();
}

async function openedOn(state: OnboardingState, name: string): Promise<void> {
	harness = createOnboardingHarness({ state });
	await harness.controller.load();
	harness.controller.send({ type: "get-started" });
	harness.controller.send({ type: "choose", provider: name });
}

function button(label: string) {
	return wrapper.findAll("button").find((item) => item.text() === label);
}

describe("the AI step with ACP agents", () => {
	afterEach(unmountView);

	async function mountAi(state: OnboardingState, name = "zeta") {
		await openedOn(state, name);
		const view = harness.controller.flow.value.view;
		if (view.kind !== "ai") throw new Error("not on the AI step");
		wrapper = mount(OnboardingAi, {
			props: { view },
			global: { provide: harness.provide, stubs: ONBOARDING_STUBS },
		});
	}

	async function showChoice(): Promise<void> {
		const view = harness.controller.flow.value.view;
		if (view.kind !== "ai") throw new Error("not on the AI step");
		await wrapper.setProps({ view });
	}

	it("lists the ACP agents after Claude and Codex, from the sidecar's statuses (fails a list that stays at two cards)", async () => {
		await mountAi(withAgents());
		const cards = wrapper.findAll("[data-provider]");
		expect(cards.map((card) => card.attributes("data-provider"))).toEqual([
			"claude",
			"codex",
			"zeta",
			"omega",
		]);
		expect(cards[2].text()).toContain("zeta Agent");
		expect(cards[3].text()).toContain("Not installed");
	});

	it("opens the ACP view when an agent that is not signed in is picked", async () => {
		await mountAi(withAgents());
		await button("Continue")?.trigger("click");
		expect(harness.controller.flow.value.view).toEqual({
			kind: "acp",
			provider: "zeta",
		});
	});

	it("words the hint of a Claude login as before, and of a signed-in agent from its label (fails a hint that words every login as Codex's)", async () => {
		await mountAi(
			withAgents({ claude: CLAUDE_LOGIN, zeta: ZETA_SIGNED_IN }),
			"claude",
		);
		expect(wrapper.text()).toContain(
			"Found a Claude login on this machine (owner@example.com).",
		);
		await wrapper.find('[data-provider="zeta"] input').trigger("change");
		await showChoice();
		expect(wrapper.text()).toContain(
			"zeta Agent is signed in on this machine.",
		);
	});
});

describe("the ACP view", () => {
	afterEach(unmountView);

	async function mountAcp(state: OnboardingState, name = "zeta") {
		await openedOn(state, name);
		wrapper = mount(OnboardingAcp, {
			props: { view: { kind: "acp", provider: name } },
			global: { provide: harness.provide, stubs: ONBOARDING_STUBS },
		});
	}

	it("shows the sign-in command and the second-tier note, with Check again (fails a view that names no command)", async () => {
		await mountAcp(withAgents());
		const notice = wrapper.find('[data-acp-notice="sign-in"]');
		expect(notice.text()).toBe(
			"Run `zeta-cli login` in a terminal and sign in.",
		);
		expect(wrapper.text()).toContain("second-tier agent");
		expect(wrapper.text()).toContain("no MCP mode and no Plan mode");
		expect(wrapper.find('[data-acp-notice="install"]').exists()).toBe(false);
		expect(button("Check again")).toBeDefined();
	});

	it("shows an install notice naming the npm package, not the sign-in notice, while the CLI is missing", async () => {
		await mountAcp(withAgents(), "omega");
		const notice = wrapper.find('[data-acp-notice="install"]');
		expect(notice.text()).toContain("@acme/omega-cli");
		expect(wrapper.find('[data-acp-notice="sign-in"]').exists()).toBe(false);
	});

	it("posts the check on Check again, and leads to the connected view once the login reads signed in", async () => {
		await mountAcp(withAgents());
		harness.api.checkAcp.mockResolvedValueOnce(
			withAgents({ zeta: ZETA_SIGNED_IN }),
		);
		await button("Check again")?.trigger("click");
		await flushPromises();
		expect(harness.api.checkAcp).toHaveBeenCalledExactlyOnceWith("zeta");
		expect(harness.controller.flow.value.view).toEqual({
			kind: "connected",
			provider: "zeta",
		});
	});

	it("says the agent is not signed in yet when the check finds it still signed out", async () => {
		await mountAcp(withAgents());
		harness.api.checkAcp.mockResolvedValueOnce(
			withAgents({ zeta: { status: "signed-out" } }),
		);
		await button("Check again")?.trigger("click");
		await flushPromises();
		expect(wrapper.text()).toContain("zeta Agent is not signed in yet.");
	});

	it("names the connected agent from its label", async () => {
		harness = createOnboardingHarness({
			state: withAgents({ zeta: ZETA_SIGNED_IN }, { provider: "zeta" }),
		});
		await harness.controller.load();
		wrapper = mount(OnboardingConnected, {
			props: { view: { kind: "connected", provider: "zeta" } },
			global: { provide: harness.provide, stubs: ONBOARDING_STUBS },
		});
		expect(wrapper.text()).toContain("zeta Agent is connected");
	});
});
