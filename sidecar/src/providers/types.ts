import type { AgentProvider, AgentProviderOptions } from "../agent/provider.js";
import type { McpHttpRegistry } from "../mcp/http-binding.js";
import type { AiMcpServerDeps } from "../mcp/types.js";
import type { ProviderUnavailableCode } from "../constants/providers.js";
import type {
  ProviderName,
  ProviderTier,
  SavedSession,
} from "../state/types.js";

/**
 * What the sidecar's own runtime offers a provider — whichever one it is.
 *
 * Nothing here is specific to a backend: an agent that runs out of process
 * needs somewhere to keep its state and an MCP endpoint it can reach, and those
 * are the same two needs whoever answers them. A provider that runs in-process
 * ignores the lot; its MCP server reaches it through the session context.
 */
export interface ProviderHostRuntime {
  stateDir: string;
  /** Per-conversation MCP endpoints, addressed by bearer token over loopback. */
  mcpHttpRegistry: McpHttpRegistry;
  getMcpUrl: () => string;
}

/**
 * The host runtime plus the per-conversation tool deps, which only the WS layer
 * can build (ask_user has to reach the right chat).
 */
export interface ProviderRuntime extends ProviderHostRuntime {
  createMcpDeps: (conversationId: string) => AiMcpServerDeps;
}

/**
 * What a provider needs to start a short-lived backend of its own, outside any
 * conversation, such as the one that reads Codex's model catalog.
 */
export interface ProviderCatalogHost {
  stateDir: string;
  hostProjectRoot: string;
  moduleRoots: readonly string[];
}

export interface ProviderAvailability {
  available: boolean;
  /** Why the provider is greyed out, in English; absent when it is available. */
  reason?: string;
  /** Names the reason when the dashboard has its own wording for it. */
  code?: ProviderUnavailableCode;
}

/**
 * What an availability check needs to know of the install: where the project
 * is, which is where an agent CLI installed as one of its dependencies lives.
 */
export interface AvailabilityContext {
  hostProjectRoot: string;
}

/**
 * A provider as the dashboards list it: its availability and what to show or
 * say about it, sent to them as it is.
 */
export interface ProviderStatus extends ProviderAvailability {
  label: string;
  tier: ProviderTier;
  /** What the owner runs in a terminal to sign in. Providers of the ACP tier only. */
  signInCommand?: string;
  /** What the owner installs when the CLI is missing. Providers of the ACP tier only. */
  npmPackage?: string;
}

export type ProviderStatusMap = Record<ProviderName, ProviderStatus>;

export const AVAILABLE: ProviderAvailability = { available: true };

export function unavailable(
  reason: string,
  code?: ProviderUnavailableCode,
): ProviderAvailability {
  return { available: false, reason, code };
}

/**
 * One agent backend, declaring itself rather than being known by name.
 *
 * Adding a provider means adding a module here and a name to PROVIDER_NAMES:
 * every `Record<ProviderName, …>` then fails to compile until the new one is
 * wired, which is the checklist.
 */
export interface ProviderModule {
  name: ProviderName;
  create(
    options: AgentProviderOptions,
    runtime: ProviderRuntime,
  ): AgentProvider;
  /** Whether this install can actually drive the backend, and why not. */
  checkAvailability(context: AvailabilityContext): ProviderAvailability;
  /**
   * Clears what a previous sidecar left running, before anything new starts.
   * Omitted by a backend that leaves nothing behind. `resumable` holds the ids
   * of the conversations whose saved session is this backend's: what they keep
   * on disk is not an orphan.
   */
  reapOrphans?(stateDir: string, resumable: readonly string[]): Promise<void>;
  /**
   * Deletes what the backend keeps on disk for a deleted conversation. `saved`
   * is the conversation's saved session, whichever backend's it is. Never
   * rejects. Omitted by a backend that keeps nothing.
   */
  discardSession?(
    stateDir: string,
    conversationId: string,
    saved: SavedSession | undefined,
  ): Promise<void>;
}
