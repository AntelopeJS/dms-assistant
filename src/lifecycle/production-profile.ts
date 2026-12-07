import type { ResolvedAIConfig } from "../config";
import type {
  DenyAfterMinutes,
  Subscription,
  ThinkingLevel,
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
