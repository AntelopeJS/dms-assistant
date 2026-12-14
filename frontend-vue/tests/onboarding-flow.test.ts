import { describe, expect, it } from "vitest";
import type {
	OnboardingState,
	ProviderLogin,
} from "../app/onboarding/contract";
import {
	firstFlow,
	loginWorks,
	transition,
	workingLogin,
} from "../app/onboarding/flow";
import {
	acpStatus,
	NATIVE_STATUSES,
	onboardingState,
	UNCHECKED,
} from "./support/onboarding";

const SIGNED_OUT: ProviderLogin = { status: "signed-out" };
const CLAUDE_CLI: ProviderLogin = {
	status: "signed-in",
	source: "claude-cli",
	email: "owner@example.com",
	plan: "max",
};

function state(
	logins: Partial<OnboardingState["logins"]> = {},
	provider: OnboardingState["provider"] = "claude",
): OnboardingState {
	return {
		provider,
		providers: NATIVE_STATUSES,
		logins: { claude: SIGNED_OUT, codex: SIGNED_OUT, ...logins },
	};
}

describe("the view the connect block opens on", () => {
	it("is Connected on the assistant's provider while its login works", () => {
		const flow = firstFlow(state({ claude: CLAUDE_CLI }));
		expect(flow.view).toEqual({ kind: "connected", provider: "claude" });
		expect(flow.history).toEqual([]);
	});

	it("is the AI step with the assistant's provider chosen when no login works (fails a flow that opens on a welcome or a Continue)", () => {
		expect(firstFlow(state()).view).toEqual({ kind: "ai", choice: "claude" });
	});

	it("offers the other provider's login on the AI step when the assistant's own is signed out", () => {
		const flow = firstFlow(state({ codex: CLAUDE_CLI }));
		expect(flow.view).toEqual({ kind: "ai", choice: "codex" });
	});

	it("is the AI step for an expired login, the assistant's provider chosen", () => {
		const expired: ProviderLogin = { status: "expired", source: "saved" };
		const flow = firstFlow(state({ claude: expired }));
		expect(flow.view).toEqual({ kind: "ai", choice: "claude" });
		expect(loginWorks(state({ claude: expired }))).toBe(false);
	});
});

/** The state of a sidecar that has just started, with ACP agents it has not yet checked. */
function acpState(
	logins: Partial<OnboardingState["logins"]>,
	provider: OnboardingState["provider"],
): OnboardingState {
	return onboardingState(
		{ zeta: UNCHECKED, omega: UNCHECKED, ...logins },
		{
			provider,
			providers: [...NATIVE_STATUSES, acpStatus("zeta"), acpStatus("omega")],
		},
	);
}

describe("an ACP agent nobody has checked since the sidecar started", () => {
	it("counts as working for the provider the assistant runs on, whose login only the agent can tell (fails a flow that reads unchecked as signed out, which shows the block on every dashboard load)", () => {
		const unchecked = acpState({}, "zeta");
		expect(loginWorks(unchecked)).toBe(true);
		expect(workingLogin(unchecked)).toBe("zeta");
		expect(firstFlow(unchecked).view).toEqual({
			kind: "connected",
			provider: "zeta",
		});
	});

	it("never counts as another working login than the assistant's own (fails a flow that offers an agent nobody has checked as the login found)", () => {
		const unchecked = acpState({}, "claude");
		expect(loginWorks(unchecked)).toBe(false);
		expect(workingLogin(unchecked)).toBeNull();
		expect(firstFlow(unchecked).view).toEqual({ kind: "ai", choice: "claude" });
	});

	it("does not hide that the assistant's own agent is signed out, once the agent said so (fails a flow that counts every agent the assistant runs on as working)", () => {
		const signedOut = acpState({ zeta: SIGNED_OUT }, "zeta");
		expect(loginWorks(signedOut)).toBe(false);
		expect(workingLogin(signedOut)).toBeNull();
		expect(firstFlow(signedOut).view).toEqual({ kind: "ai", choice: "zeta" });
	});

	it("leaves a signed-in agent the way to be offered as the login found when the assistant's own provider is signed out", () => {
		const other = acpState(
			{ omega: { status: "signed-in", source: "agent-cli" } },
			"claude",
		);
		expect(workingLogin(other)).toBe("omega");
		expect(firstFlow(other).view).toEqual({ kind: "ai", choice: "omega" });
	});
});

describe("moving through the connect block", () => {
	it("lands on Connected once a sign-in works, and clears the history (fails a flow that leaves Back leading to the sign-in)", () => {
		const ai = firstFlow(state());
		const codex = transition(
			transition(ai, { type: "choose", provider: "codex" }),
			{ type: "sign-in", provider: "codex" },
		);
		expect(codex.view).toEqual({ kind: "codex", mode: "idle" });
		expect(codex.history).toEqual([{ kind: "ai", choice: "codex" }]);
		const connected = transition(codex, {
			type: "signed-in",
			provider: "codex",
		});
		expect(connected.view).toEqual({ kind: "connected", provider: "codex" });
		expect(connected.history).toEqual([]);
	});

	it("lands on Connected from the AI step for a provider already signed in", () => {
		const ai = firstFlow(state({ codex: CLAUDE_CLI }));
		expect(
			transition(ai, { type: "signed-in", provider: "codex" }).view,
		).toEqual({ kind: "connected", provider: "codex" });
	});

	it("offers the AI step again from Connected, and Back returns to Connected", () => {
		const connected = firstFlow(state({ claude: CLAUDE_CLI }));
		const another = transition(connected, { type: "choose-another" });
		expect(another.view).toEqual({ kind: "ai", choice: null });
		expect(transition(another, { type: "back" }).view).toEqual(connected.view);
	});

	it("goes back to the view it came from, and stays when there is none (fails a flow that leaves the block on a view that no longer exists)", () => {
		const ai = firstFlow(state());
		const token = transition(ai, { type: "sign-in", provider: "claude" });
		expect(token.view).toEqual({ kind: "claude" });
		expect(transition(token, { type: "back" }).view).toEqual(ai.view);
		expect(transition(ai, { type: "back" })).toEqual(ai);
	});

	it("takes the Codex mode only while on the Codex view", () => {
		const ai = firstFlow(state());
		expect(transition(ai, { type: "codex", mode: "waiting" })).toEqual(ai);
	});
});
