import type {
	ApprovalMode,
	NativeProviderName,
	ProviderName,
	Scope,
} from "./protocol";

export type ThinkingLevel = "off" | "low" | "medium" | "high";
export type { NativeProviderName, ProviderName };

/**
 * How a provider is driven. A native one has its own interface in the chat;
 * an ACP one is a second tier with no Safe scope and no Plan mode, listed by
 * the sidecar and never named by the dashboard.
 */
export type ProviderTier = "native" | "acp";

/** The unavailability reasons the panel words itself (sidecar `PROVIDER_UNAVAILABLE_CODES`). */
export type ProviderUnavailableCode =
	"codex_not_signed_in" | "acp_not_signed_in" | "acp_cli_missing";

/** One provider as the sidecar lists it: whether it can run, and what to call it. */
export interface ProviderStatus {
	name: ProviderName;
	available: boolean;
	/** Why the provider cannot be picked, in English; absent when it is available. */
	reason?: string;
	/** Names the reason when the panel has its own wording for it. */
	code?: ProviderUnavailableCode;
	/** The product name, shown as it is in every language. */
	label: string;
	tier: ProviderTier;
	/** What the owner runs in a terminal to sign in; an ACP agent only. */
	signInCommand?: string;
	/** The npm package to install when the CLI is missing; an ACP agent only. */
	npmPackage?: string;
}

/**
 * The default approval mode of new chats: one per native provider, and one
 * shared by every ACP agent, which is never `plan`.
 */
export type DefaultModes = Record<NativeProviderName | "acp", ApprovalMode>;

export interface AppSettings {
	provider: ProviderName;
	defaultModes: DefaultModes;
	thinking: ThinkingLevel;
	/** The default scope of new chats. */
	generationMode: Scope;
	allowLocalSkills: boolean;
	notifyRequests: boolean;
	requestTimeoutMinutes: number;
	/**
	 * Read-only capability pushed by the sidecar: whether the Builder is present.
	 */
	builderAvailable: boolean;
	/**
	 * Read-only capability pushed by the sidecar: the backends this install
	 * lists, in the order the sidecar lists them, with whether each can run.
	 */
	providers: readonly ProviderStatus[];
}
