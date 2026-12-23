import type { ProviderName, ProviderStatus } from "../chat/types/settings";

/** The AI an assistant conversation runs on: Claude, Codex, or an ACP agent the sidecar lists. */
export type { ProviderName, ProviderStatus };

/** Where a working login comes from. `env` always wins and cannot be changed from the UI. */
export type LoginSource =
	"env" | "saved" | "claude-cli" | "chatgpt" | "agent-cli";

/**
 * One provider's login as the sidecar sees it. `unchecked`: nobody has run or checked the agent
 * since the sidecar started, so it counts as signed in only for the provider the assistant runs on.
 */
export type ProviderLogin =
	| { status: "signed-out" }
	| { status: "unchecked" }
	| { status: "signed-in"; source: LoginSource; email?: string; plan?: string }
	| { status: "expired"; source: LoginSource; email?: string };

/** `GET /ai/onboarding`. */
export interface OnboardingState {
	/** The provider the assistant runs on. */
	provider: ProviderName;
	/** Every provider the sidecar lists, in the order the AI step lists them. */
	providers: readonly ProviderStatus[];
	/** The login of each provider; a provider with no entry reads as `unchecked`. */
	logins: Record<ProviderName, ProviderLogin>;
	/** OpenAI's authorize URL for a new sign-in attempt, while Codex is signed out. */
	codexLoginUrl?: string;
}

/** Why a pasted Claude token does not work; `unsaved`: it works, but this machine could not store it. */
export type ClaudeTokenProblem =
	"rejected" | "unreachable" | "malformed" | "unsaved";

/** `POST /ai/onboarding/claude-token`: the token, checked live against Anthropic and saved when it works. */
export type ClaudeTokenCheck =
	| { ok: true; email?: string; plan?: string }
	| { ok: false; reason: ClaudeTokenProblem };

/** The backend's onboarding routes, owner-only, under the module's `/ai` prefix. */
export const ONBOARDING_PATH = "/ai/onboarding";
/** The key the server's render and the browser both read the state under, so the browser finds the server's answer in the page. */
export const ONBOARDING_STATE_KEY = "dms-assistant:onboarding-state";
export const CLAUDE_TOKEN_PATH = `${ONBOARDING_PATH}/claude-token`;
export const PROVIDER_PATH = `${ONBOARDING_PATH}/provider`;
/** Starts an ACP agent to see whether it is signed in, and answers the onboarding state. */
export const ACP_CHECK_PATH = `${ONBOARDING_PATH}/acp-check`;
/** Completes a ChatGPT sign-in from the address a remote browser could not load. */
export const CODEX_CALLBACK_PATH = "/ai/codex/callback";

const UNCHECKED: ProviderLogin = { status: "unchecked" };

/** A provider's login; one the sidecar sent none for reads as unchecked. */
export function loginOf(
	state: Pick<OnboardingState, "logins">,
	provider: ProviderName,
): ProviderLogin {
	return Object.hasOwn(state.logins, provider)
		? state.logins[provider]
		: UNCHECKED;
}
