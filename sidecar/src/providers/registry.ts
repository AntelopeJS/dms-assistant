import {
  ACP_AGENTS,
  type AcpAgentName,
  isAcpAgentName,
} from "../constants/acp-agents.js";
import { providerLabel } from "../constants/providers.js";
import type { ConversationEntry } from "../state/conversations.js";
import { keyedRecord } from "../state/keyed-record.js";
import {
  type NativeProviderName,
  PROVIDER_NAMES,
  type ProviderName,
  providerTier,
  type SavedSession,
} from "../state/types.js";
import { createAcpModule } from "./acp/module.js";
import { claudeModule } from "./claude/module.js";
import { codexModule } from "./codex/module.js";
import type {
  AvailabilityContext,
  ProviderModule,
  ProviderStatus,
  ProviderStatusMap,
} from "./types.js";

const nativeModules: Record<NativeProviderName, ProviderModule> = {
  claude: claudeModule,
  codex: codexModule,
};

const acpModules = new Map<AcpAgentName, ProviderModule>();

/** The module of an ACP agent, made once from its entry of the table. */
function acpModule(name: AcpAgentName): ProviderModule {
  const known = acpModules.get(name);
  if (known !== undefined) return known;
  const made = createAcpModule(name);
  acpModules.set(name, made);
  return made;
}

/** The backend the sidecar drives for a provider, declaring its own wiring. */
export function providerModule(name: ProviderName): ProviderModule {
  return isAcpAgentName(name) ? acpModule(name) : nativeModules[name];
}

/** What the table says of an ACP agent that no native provider has to say. */
function acpDetails(
  name: ProviderName,
): Pick<ProviderStatus, "signInCommand" | "npmPackage"> {
  if (!isAcpAgentName(name)) return {};
  const { signInCommand, npmPackage } = ACP_AGENTS[name];
  return { signInCommand, npmPackage };
}

/**
 * Per-provider status, as exposed next to `builderAvailable` in GET /settings,
 * in the order the dashboards list the providers.
 */
export function getProviderStatuses(
  context: AvailabilityContext,
): ProviderStatusMap {
  return keyedRecord(PROVIDER_NAMES, (name): ProviderStatus => ({
    ...providerModule(name).checkAvailability(context),
    label: providerLabel(name),
    tier: providerTier(name),
    ...acpDetails(name),
  }));
}

export function isProviderAvailable(
  name: ProviderName,
  context: AvailabilityContext,
): boolean {
  return providerModule(name).checkAvailability(context).available;
}

/** Why the provider cannot be driven, or undefined when it can. */
export function providerUnavailableReason(
  name: ProviderName,
  context: AvailabilityContext,
): string | undefined {
  return providerModule(name).checkAvailability(context).reason;
}

/**
 * Clears whatever a previous sidecar left running, for every backend that has
 * something to clear. Runs before anything new starts. What a conversation's
 * saved session keeps on disk stays.
 */
export async function reapOrphanProviders(
  stateDir: string,
  entries: readonly ConversationEntry[],
): Promise<void> {
  const reaping: Promise<void>[] = [];
  for (const name of PROVIDER_NAMES) {
    const module = providerModule(name);
    if (module.reapOrphans === undefined) continue;
    const resumable = entries
      .filter((entry) => entry.conversation.savedSession?.provider === name)
      .map((entry) => entry.id);
    reaping.push(module.reapOrphans(stateDir, resumable));
  }
  await Promise.all(reaping);
}

/**
 * Deletes what every backend keeps on disk for a deleted conversation, given
 * the saved session the conversation had.
 */
export async function discardSavedSessions(
  stateDir: string,
  conversationId: string,
  saved: SavedSession | undefined,
): Promise<void> {
  await Promise.all(
    PROVIDER_NAMES.map(
      async (name) =>
        await providerModule(name).discardSession?.(
          stateDir,
          conversationId,
          saved,
        ),
    ),
  );
}
