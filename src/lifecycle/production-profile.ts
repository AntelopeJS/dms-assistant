import type { ResolvedAIConfig } from "../config";
import {
  type DenyAfterMinutes,
  PRODUCTION_PROVIDERS,
  type Subscription,
  type ThinkingLevel,
  UNSUPPORTED_PRODUCTION_PROVIDER_MESSAGE,
} from "../constants/production";

/**
 * What a production sidecar is told on its command line: the assistant's
 * configuration, which its settings then cannot change.
 */
export interface ProductionProfile {
  subscription: Subscription;
  provider: string;
  model: string;
  thinking: ThinkingLevel;
  requestTimeoutMinutes: DenyAfterMinutes;
  notifyRequests: boolean;
}

/** The profile of a production sidecar, from the module's configuration and the DMS's subscription. */
export function productionProfile(
  config: ResolvedAIConfig,
  subscription: Subscription,
): ProductionProfile {
  return {
    subscription,
    provider: config.provider,
    model: config.model,
    thinking: config.thinking,
    requestTimeoutMinutes: config.unansweredRequests.denyAfterMinutes,
    notifyRequests: config.unansweredRequests.notify,
  };
}

/**
 * Refuses a production configuration under a server subscription that names an
 * agent other than Claude or Codex: a member subscription ignores the key.
 *
 * @throws Error naming the key to fix
 */
export function assertProductionProvider(
  config: ResolvedAIConfig,
  subscription: Subscription,
): void {
  if (subscription !== "server") return;
  const isSupported = PRODUCTION_PROVIDERS.some(
    (provider) => provider === config.provider,
  );
  if (!isSupported) throw new Error(UNSUPPORTED_PRODUCTION_PROVIDER_MESSAGE);
}
