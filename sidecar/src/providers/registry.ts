import type { ConversationEntry } from "../state/conversations.js";
import {
  PROVIDER_NAMES,
  type ProviderName,
  type SavedSession,
} from "../state/types.js";
import { claudeModule } from "./claude/module.js";
import { codexModule } from "./codex/module.js";
import type { ProviderAvailabilityMap, ProviderModule } from "./types.js";

/** The backend the sidecar drives for a provider, declaring its own wiring. */
export function providerModule(name: ProviderName): ProviderModule {
  switch (name) {
    case "claude":
      return claudeModule;
    case "codex":
      return codexModule;
  }
}

/** Per-provider verdict, as exposed next to `builderAvailable` in GET /settings. */
export function getProviderAvailability(): ProviderAvailabilityMap {
  return {
    claude: claudeModule.checkAvailability(),
    codex: codexModule.checkAvailability(),
  };
}

export function isProviderAvailable(name: ProviderName): boolean {
  return providerModule(name).checkAvailability().available;
}

/** Why the provider cannot be driven, or undefined when it can. */
export function providerUnavailableReason(
  name: ProviderName,
): string | undefined {
  return providerModule(name).checkAvailability().reason;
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
