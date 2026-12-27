import { afterEach, describe, expect, it, vi } from "vitest";
import { shallowRef } from "vue";
import type { ProviderLogin } from "../app/onboarding/contract";
import {
	CODEX_POLL_MS,
	type ConnectController,
} from "../app/onboarding/controller";
import { publicOnboarding } from "../app/onboarding/runtime";
import {
	acpStatus,
	CLAUDE_LOGIN,
	createOnboardingHarness,
	NATIVE_STATUSES,
	type OnboardingHarness,
	onboardingState,
	SIGNED_OUT,
	UNCHECKED,
} from "./support/onboarding";

const harnesses: OnboardingHarness[] = [];

function harnessed(
	options: Parameters<typeof createOnboardingHarness>[0],
): OnboardingHarness {
	const harness = createOnboardingHarness(options);
	harnesses.push(harness);
	return harness;
}

afterEach(() => {
	harnesses.splice(0).forEach((harness) => harness.controller.stop());
	vi.useRealTimers();
});

describe("the onboarding another module opens", () => {
	it("is available once the controller exists, and opens the Settings page, where the block always shows", () => {
		const navigate = vi.fn<(path: string) => void>();
		const { controller } = harnessed({});
		const slot = shallowRef<ConnectController | null>(null);
		const onboarding = publicOnboarding(slot, navigate);
		expect(onboarding.isAvailable).toBe(false);

		slot.value = controller;
		expect(onboarding.isAvailable).toBe(true);

		onboarding.open();
		expect(navigate).toHaveBeenCalledExactlyOnceWith("/modules/ai/settings");
	});

	it("opens the DMS new-mockup page for the connect-database step, where a database connects now (fails a popup that still opens a connect form)", () => {
		const navigate = vi.fn<(path: string) => void>();
		const onboarding = publicOnboarding(shallowRef(null), navigate);

		onboarding.open("connect-database");

		expect(navigate).toHaveBeenCalledExactlyOnceWith("/mockups/new");
	});
});

describe("reading the state", () => {
	it("is unread until the backend answers, and reads again on the next call after a failure (fails a controller that keeps the first failure)", async () => {
		const { controller, api } = harnessed({
			state: onboardingState({ claude: CLAUDE_LOGIN }),
		});
		const answer = await api.readState();
		api.readState.mockRejectedValueOnce(new Error("503"));

		await expect(controller.load()).rejects.toThrow("503");
		expect(controller.isRead.value).toBe(false);
		expect(controller.works.value).toBe(false);

		api.readState.mockResolvedValue(answer);
		await controller.load();
		expect(controller.isRead.value).toBe(true);
		expect(controller.works.value).toBe(true);
	});

	it("shares one read between calls made while it is out, and reads again when called later (fails a controller that reads once, or once per caller)", async () => {
		const { controller, api } = harnessed({});
		api.readState.mockClear();

		await Promise.all([controller.load(), controller.load()]);
		expect(api.readState).toHaveBeenCalledTimes(1);

		await controller.load();
		expect(api.readState).toHaveBeenCalledTimes(2);
	});

	it("sets the first view from the state it read: Connected while a login works, the AI step otherwise", async () => {
		const working = harnessed({
			state: onboardingState({ claude: CLAUDE_LOGIN }),
		}).controller;
		await working.load();
		expect(working.flow.value.view).toEqual({
			kind: "connected",
			provider: "claude",
		});

		const signedOut = harnessed({}).controller;
		await signedOut.load();
		expect(signedOut.flow.value.view).toEqual({ kind: "ai", choice: "claude" });
	});
});

describe("an ACP agent the assistant runs on, unchecked since the sidecar started", () => {
	const options = {
		state: onboardingState(
			{ zeta: UNCHECKED },
			{
				provider: "zeta",
				providers: [...NATIVE_STATUSES, acpStatus("zeta")],
			},
		),
	};

	it("counts as a working sign-in, not as one to draw the block for (fails a controller that reads unchecked as signed out)", async () => {
		const { controller } = harnessed(options);
		await controller.load();
		expect(controller.works.value).toBe(true);
	});

	it("stops counting once the agent said it is signed out", async () => {
		const { controller, api } = harnessed(options);
		await controller.load();
		api.checkAcp.mockResolvedValue(
			onboardingState(
				{ zeta: SIGNED_OUT },
				{
					provider: "zeta",
					providers: [...NATIVE_STATUSES, acpStatus("zeta")],
				},
			),
		);

		expect(await controller.checkAcp("zeta")).toBe(false);
		expect(controller.works.value).toBe(false);
	});
});

describe("making a login the assistant's", () => {
	it("sets the provider, then lands on its Connected view with no way back to the sign-in", async () => {
		const { controller, api } = harnessed({
			state: onboardingState({
				codex: { status: "signed-in", source: "chatgpt" },
			}),
		});
		await controller.load();
		controller.send({ type: "choose-another" });

		await controller.useLogin("codex");

		expect(api.setProvider).toHaveBeenCalledWith("codex");
		expect(controller.flow.value).toEqual({
			view: { kind: "connected", provider: "codex" },
			history: [],
		});
	});

	it("stays on the view and says why when the provider cannot be set", async () => {
		const { controller, api } = harnessed({});
		await controller.load();
		api.setProvider.mockRejectedValue(new Error("config is read only"));
		const before = controller.flow.value;

		await controller.useLogin("codex");

		expect(controller.problem.value).toBe("config is read only");
		expect(controller.flow.value).toBe(before);
	});

	it("says the backend's message when the request is refused (fails if the HTTP error's own text shows)", async () => {
		const { controller, api } = harnessed({});
		await controller.load();
		api.setProvider.mockRejectedValue(
			Object.assign(new Error('[POST] "/ai/onboarding/provider": 503'), {
				data: { message: "The assistant isn't running." },
			}),
		);

		await controller.useLogin("codex");

		expect(controller.problem.value).toBe("The assistant isn't running.");
	});
});

async function waitingForChatGpt(): Promise<OnboardingHarness> {
	const harness = harnessed({
		state: onboardingState(
			{},
			{ codexLoginUrl: "https://auth.openai.com/authorize?state=1" },
		),
	});
	await harness.controller.load();
	harness.controller.send({ type: "sign-in", provider: "codex" });
	harness.controller.signInWithChatGpt();
	return harness;
}

function lateAnswer(api: OnboardingHarness["api"]) {
	let answer: (state: ReturnType<typeof onboardingState>) => void = () =>
		undefined;
	api.readState.mockImplementation(
		() => new Promise((resolve) => (answer = resolve)),
	);
	return {
		signedIn: () =>
			answer(
				onboardingState({ codex: { status: "signed-in", source: "chatgpt" } }),
			),
	};
}

describe("signing in with ChatGPT", () => {
	it("asks every two seconds whether the sign-in completed, then runs the assistant on Codex and stops asking", async () => {
		vi.useFakeTimers();
		const harness = await waitingForChatGpt();
		const { controller, api } = harness;
		expect(harness.openTab).toHaveBeenCalledWith(
			"https://auth.openai.com/authorize?state=1",
		);
		api.readState.mockClear();

		await vi.advanceTimersByTimeAsync(CODEX_POLL_MS);
		expect(api.readState).toHaveBeenCalledTimes(1);
		expect(controller.flow.value.view).toEqual({
			kind: "codex",
			mode: "waiting",
		});

		const codex: ProviderLogin = {
			status: "signed-in",
			source: "chatgpt",
			email: "owner@example.com",
		};
		api.readState.mockResolvedValue(onboardingState({ codex }));
		await vi.advanceTimersByTimeAsync(CODEX_POLL_MS);
		expect(api.setProvider).toHaveBeenCalledWith("codex");
		expect(controller.flow.value.view).toEqual({
			kind: "connected",
			provider: "codex",
		});

		await vi.advanceTimersByTimeAsync(CODEX_POLL_MS * 3);
		expect(api.readState).toHaveBeenCalledTimes(2);
	});

	it("polls with no popup to be open, and stops when the user leaves the waiting view", async () => {
		vi.useFakeTimers();
		const { controller, api } = await waitingForChatGpt();
		api.readState.mockClear();

		controller.send({ type: "back" });
		await vi.advanceTimersByTimeAsync(CODEX_POLL_MS * 3);

		expect(api.readState).not.toHaveBeenCalled();
	});

	it("stops polling when the controller stops", async () => {
		vi.useFakeTimers();
		const { controller, api } = await waitingForChatGpt();
		api.readState.mockClear();

		controller.stop();
		await vi.advanceTimersByTimeAsync(CODEX_POLL_MS * 3);

		expect(api.readState).not.toHaveBeenCalled();
	});

	it("drops a poll answer that arrives after the user went back from the waiting view", async () => {
		vi.useFakeTimers();
		const { controller, api } = await waitingForChatGpt();
		const late = lateAnswer(api);
		await vi.advanceTimersByTimeAsync(CODEX_POLL_MS);
		controller.send({ type: "back" });
		controller.send({ type: "sign-in", provider: "claude" });
		late.signedIn();
		await vi.advanceTimersByTimeAsync(10);
		expect(controller.flow.value.view.kind).toBe("claude");
		expect(api.setProvider).not.toHaveBeenCalled();
		expect(controller.state.value?.logins.codex.status).toBe("signed-out");
	});
});
