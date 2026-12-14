import { loginOf, type OnboardingState, type ProviderName } from "./contract";

/** The ChatGPT sign-in: before it, waiting for the new tab, or pasting the address a remote browser could not load. */
type CodexMode = "idle" | "waiting" | "remote";

/** What the connect block shows. Each view holds only what it is about; the data it lists is read where it is drawn. */
export type ConnectView =
	| { kind: "ai"; choice: ProviderName | null }
	| { kind: "claude" }
	| { kind: "codex"; mode: CodexMode }
	| { kind: "acp"; provider: ProviderName }
	| { kind: "connected"; provider: ProviderName };

export interface ConnectFlow {
	view: ConnectView;
	/** The views Back returns to, latest last. */
	history: readonly ConnectView[];
}

/**
 * What a view sends. `signed-in` lands on Connected and clears the history, since what came before
 * a working login is behind the user; the AI step sends it too for a provider already signed in.
 * `back` with no history stays on the view.
 */
export type FlowEvent =
	| { type: "choose-another" }
	| { type: "choose"; provider: ProviderName }
	| { type: "sign-in"; provider: ProviderName }
	| { type: "codex"; mode: CodexMode }
	| { type: "signed-in"; provider: ProviderName }
	| { type: "back" };

/** A login found working. Only the sidecar's own finding counts: an agent nobody has checked yet is not signed in. */
function isSignedIn(state: OnboardingState, provider: ProviderName): boolean {
	return loginOf(state, provider).status === "signed-in";
}

/**
 * Whether the assistant has a working sign-in: its own provider's. An ACP agent reads `unchecked`
 * after every sidecar start, since its sign-in is the CLI's and only the agent can say whether it
 * holds one: the agent the owner picked counts as working until a turn or a check finds it signed
 * out, or the block would show on every dashboard load. Another provider counts only once it was
 * found signed in. The one definition of a working sign-in: the DMS new-mockup page's slot, the
 * public assistant actions and the block's first view all read it.
 */
export function loginWorks(state: OnboardingState): boolean {
	const { status } = loginOf(state, state.provider);
	return status === "signed-in" || status === "unchecked";
}

/** The login the assistant can run on: its provider's, else the first one the sidecar lists that works. */
export function workingLogin(state: OnboardingState): ProviderName | null {
	if (loginWorks(state)) return state.provider;
	return (
		state.providers.find(({ name }) => isSignedIn(state, name))?.name ?? null
	);
}

/**
 * The flow the block opens on: Connected on the assistant's provider while its login works, else
 * the AI step on a login another provider holds, or on the assistant's own provider.
 */
export function firstFlow(state: OnboardingState): ConnectFlow {
	if (loginWorks(state)) {
		return {
			view: { kind: "connected", provider: state.provider },
			history: [],
		};
	}
	return {
		view: { kind: "ai", choice: workingLogin(state) ?? state.provider },
		history: [],
	};
}

/** The view that signs in to a provider: Claude and Codex have their own, every ACP agent shares one. */
function signInView(provider: ProviderName): ConnectView {
	switch (provider) {
		case "claude":
			return { kind: "claude" };
		case "codex":
			return { kind: "codex", mode: "idle" };
		default:
			return { kind: "acp", provider };
	}
}

function go(flow: ConnectFlow, view: ConnectView): ConnectFlow {
	return { view, history: [...flow.history, flow.view] };
}

function back(flow: ConnectFlow): ConnectFlow {
	const previous = flow.history.at(-1);
	if (previous === undefined) return flow;
	return { view: previous, history: flow.history.slice(0, -1) };
}

/** The flow after an event. An event the view does not offer leaves it as it is. */
export function transition(flow: ConnectFlow, event: FlowEvent): ConnectFlow {
	switch (event.type) {
		case "choose-another":
			return go(flow, { kind: "ai", choice: null });
		case "choose":
			return flow.view.kind === "ai"
				? { ...flow, view: { kind: "ai", choice: event.provider } }
				: flow;
		case "sign-in":
			return go(flow, signInView(event.provider));
		case "codex":
			return flow.view.kind === "codex"
				? { ...flow, view: { kind: "codex", mode: event.mode } }
				: flow;
		case "signed-in":
			return {
				view: { kind: "connected", provider: event.provider },
				history: [],
			};
		case "back":
			return back(flow);
	}
}
