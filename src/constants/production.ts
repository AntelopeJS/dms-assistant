/** The agent and model a production assistant runs on when the module config names none; the sidecar's table validates the agent. */
export const DEFAULT_PROVIDER = "claude";

/** The agents a production assistant runs on; the second tier is a development choice. */
export const PRODUCTION_PROVIDERS = ["claude", "codex"] as const;
export type ProductionProvider = (typeof PRODUCTION_PROVIDERS)[number];

/** Why a production project that names another agent does not start. */
export const UNSUPPORTED_PRODUCTION_PROVIDER_MESSAGE =
  "In production the assistant supports only Claude or Codex (dmsAssistant.provider).";
export const DEFAULT_MODEL = "claude-opus-5-5";

export const THINKING_LEVELS = ["off", "low", "medium", "high"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];
export const DEFAULT_THINKING: ThinkingLevel = "medium";

/** Minutes an unanswered request waits for its approver before it is denied. */
export const DENY_AFTER_MINUTES = [5, 15, 30] as const;
export type DenyAfterMinutes = (typeof DENY_AFTER_MINUTES)[number];
export const DEFAULT_DENY_AFTER_MINUTES: DenyAfterMinutes = 5;
export const DEFAULT_NOTIFY_REQUESTS = true;

/** Whose agent subscription a production turn runs on. */
const SUBSCRIPTIONS = ["member", "server"] as const;
export type Subscription = (typeof SUBSCRIPTIONS)[number];

/** The subscription the answers of `/ai/access` and the sidecar name: development runs the machine's own. */
export const ACCESS_SUBSCRIPTIONS = [...SUBSCRIPTIONS, "machine"] as const;
export type AccessSubscription = (typeof ACCESS_SUBSCRIPTIONS)[number];
