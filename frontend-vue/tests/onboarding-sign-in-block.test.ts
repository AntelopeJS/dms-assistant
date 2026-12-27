/**
 * @vitest-environment jsdom
 * @packageDocumentation
 */
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick, shallowRef } from "vue";
import type {
	OnboardingState,
	ProviderLogin,
} from "../app/onboarding/contract";
import { ONBOARDING_CONTROLLER_KEY } from "../app/onboarding/runtime";
import { publicAssistantActions } from "../app/runtime/assistant-actions";
import ConnectAssistant from "../app/components/ConnectAssistant.vue";
import ConnectAssistantSlot from "../app/views/onboarding/ConnectAssistantSlot.vue";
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
import { createHarness } from "./support/panel-harness";

let harness: OnboardingHarness;
let wrapper: VueWrapper;

afterEach(() => {
	wrapper.unmount();
	harness.controller.stop();
});

function mountSlot(state: OnboardingState): void {
	harness = createOnboardingHarness({ state });
	wrapper = mount(ConnectAssistantSlot, {
		global: { provide: harness.provide, stubs: ONBOARDING_STUBS },
	});
}

const CHATGPT: ProviderLogin = {
	status: "signed-in",
	source: "chatgpt",
	email: "owner@example.com",
};

describe("the sign-in block the DMS new-mockup page draws", () => {
	it("draws nothing while the state is unread (fails a block that draws its AI step before the backend answered)", async () => {
		harness = createOnboardingHarness();
		harness.api.readState.mockImplementation(
			() => new Promise(() => undefined),
		);
		wrapper = mount(ConnectAssistantSlot, {
			global: { provide: harness.provide, stubs: ONBOARDING_STUBS },
		});
		await flushPromises();
		expect(wrapper.find("[data-connect-assistant]").exists()).toBe(false);
	});

	it("draws nothing without a controller: a user who is not the owner, production, the sidecar off", async () => {
		harness = createOnboardingHarness();
		wrapper = mount(ConnectAssistantSlot, {
			global: {
				provide: { [ONBOARDING_CONTROLLER_KEY]: shallowRef(null) },
				stubs: ONBOARDING_STUBS,
			},
		});
		await flushPromises();
		expect(wrapper.html()).toBe("<!--v-if-->");
	});

	it("draws the AI step while no login works", async () => {
		mountSlot(onboardingState());
		await harness.controller.load();
		await vi.waitFor(() =>
			expect(wrapper.find("[data-connect-assistant]").exists()).toBe(true),
		);
		expect(wrapper.text()).toContain("Which AI do you use?");
	});

	it("draws nothing for a Claude login saved by an earlier version, which keeps working with no action (fails a block that asks an existing login to sign in again)", async () => {
		mountSlot(onboardingState({ claude: CLAUDE_LOGIN }));
		await harness.controller.load();
		await flushPromises();
		expect(wrapper.find("[data-connect-assistant]").exists()).toBe(false);
	});

	it("draws nothing for a ChatGPT sign-in saved by an earlier version, once Codex is the assistant's", async () => {
		mountSlot(onboardingState({ codex: CHATGPT }, { provider: "codex" }));
		await harness.controller.load();
		await flushPromises();
		expect(wrapper.find("[data-connect-assistant]").exists()).toBe(false);
	});

	it("draws nothing for an ACP agent nobody has checked since the sidecar started, the assistant's own", async () => {
		mountSlot(
			onboardingState(
				{ zeta: UNCHECKED },
				{
					provider: "zeta",
					providers: [...NATIVE_STATUSES, acpStatus("zeta")],
				},
			),
		);
		await harness.controller.load();
		await flushPromises();
		expect(wrapper.find("[data-connect-assistant]").exists()).toBe(false);
	});

	it("leaves the page, and turns the assistant actions available, in the same reactive tick a sign-in works (fails a block that waits for a reload, or actions that stay off)", async () => {
		mountSlot(onboardingState());
		await harness.controller.load();
		await flushPromises();
		const actions = publicAssistantActions(
			shallowRef(createHarness().session),
			shallowRef(harness.controller),
		);
		await vi.waitFor(() =>
			expect(wrapper.find("[data-connect-assistant]").exists()).toBe(true),
		);
		expect(actions.isAvailable).toBe(false);

		harness.api.readState.mockResolvedValue(
			onboardingState({ claude: CLAUDE_LOGIN }),
		);
		await harness.controller.confirmLogin("claude");
		expect(actions.isAvailable).toBe(true);
		await nextTick();
		expect(wrapper.find("[data-connect-assistant]").exists()).toBe(false);
	});
});

describe("the assistant actions of a tab that runs the Builder", () => {
	it("stay off until the controller reads a working login, and stay on for an Analyst tab, which has no controller", async () => {
		harness = createOnboardingHarness({
			state: onboardingState({ claude: CLAUDE_LOGIN }),
		});
		wrapper = mount(ConnectAssistantSlot, {
			global: { provide: harness.provide, stubs: ONBOARDING_STUBS },
		});
		const owner = publicAssistantActions(
			shallowRef(createHarness().session),
			shallowRef(harness.controller),
		);
		const analyst = publicAssistantActions(
			shallowRef(createHarness(["analyst"]).session),
			shallowRef(null),
		);
		expect(owner.isAvailable).toBe(false);
		expect(analyst.isAvailable).toBe(true);

		await harness.controller.load();
		expect(owner.isAvailable).toBe(true);
	});

	it("are unavailable with no session at all", () => {
		harness = createOnboardingHarness();
		wrapper = mount(ConnectAssistantSlot, {
			global: { provide: harness.provide, stubs: ONBOARDING_STUBS },
		});
		expect(
			publicAssistantActions(shallowRef(null), shallowRef(null)).isAvailable,
		).toBe(false);
	});
});

describe("the block on the Settings page", () => {
	it("draws at any time, Connected with a way to pick another AI, when a login works", async () => {
		harness = createOnboardingHarness({
			state: onboardingState({ claude: CLAUDE_LOGIN }),
		});
		wrapper = mount(ConnectAssistant, {
			global: { provide: harness.provide, stubs: ONBOARDING_STUBS },
		});
		await harness.controller.load();
		await flushPromises();
		expect(wrapper.text()).toContain("Claude is connected");
		expect(wrapper.text()).not.toContain("Start a mockup");

		await wrapper.find("[data-use-another]").trigger("click");
		expect(wrapper.text()).toContain("Which AI do you use?");
	});

	it("reads the state again as it mounts, so it shows the logins as they stand", async () => {
		harness = createOnboardingHarness();
		await harness.controller.load();
		harness.api.readState.mockResolvedValue(
			onboardingState({ claude: CLAUDE_LOGIN }),
		);
		wrapper = mount(ConnectAssistant, {
			global: { provide: harness.provide, stubs: ONBOARDING_STUBS },
		});
		await flushPromises();
		expect(wrapper.text()).toContain("Claude is connected");
	});

	it("refreshes the page's blocks once another AI is picked, so the Settings form shows it (fails if the form beside it keeps the old AI)", async () => {
		const refreshPageBlocks = vi.fn(async () => undefined);
		vi.stubGlobal("refreshPageBlocks", refreshPageBlocks);
		harness = createOnboardingHarness({
			state: onboardingState({ claude: CLAUDE_LOGIN, codex: CHATGPT }),
		});
		wrapper = mount(ConnectAssistant, {
			global: { provide: harness.provide, stubs: ONBOARDING_STUBS },
		});
		await flushPromises();
		expect(refreshPageBlocks).not.toHaveBeenCalled();
		await harness.controller.useLogin("codex");
		await flushPromises();
		vi.unstubAllGlobals();
		expect(refreshPageBlocks).toHaveBeenCalledTimes(1);
	});
});
