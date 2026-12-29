import type {
  ProviderSession,
  ProviderSessionContext,
} from "../agent/provider.js";
import type { RunnerEvent } from "../agent/runner-events.js";
import type { AgentSession } from "../agent/session.js";
import type { TurnSettings } from "../state/settings-types.js";

export interface LiveSessions {
  /** Disposes the oldest idle sessions until there is room for one more. */
  makeRoom(): void;
  track(session: AgentSession): void;
  forget(session: AgentSession): void;
}

/**
 * Tracks live agent sessions oldest-first and caps how many run at once.
 * A session whose turn runs keeps its process, whoever asks for one.
 */
export function createLiveSessions(maxSessions: number): LiveSessions {
  const live = new Set<AgentSession>();
  return {
    makeRoom() {
      for (const oldest of live) {
        if (live.size < maxSessions) return;
        if (!oldest.isIdle()) continue;
        live.delete(oldest);
        void oldest.dispose();
      }
    },
    track(session) {
      live.add(session);
    },
    forget(session) {
      live.delete(session);
    },
  };
}

/** Reports any MCP `tool_use` events in `events` to the runner context. */
export function announceMcpCalls(
  ctx: ProviderSessionContext,
  events: readonly RunnerEvent[],
): void {
  for (const event of events) {
    if (event.type !== "tool_use" || event.item.type !== "mcp_tool") continue;
    ctx.onToolAnnounced?.(event.callId, event.item);
  }
}

/** Wraps an `AgentSession` and its mutable settings cell as a `ProviderSession`. */
export function wrapProviderSession(
  session: AgentSession,
  live: { settings: TurnSettings },
  timeoutMs: number,
): ProviderSession {
  return {
    runTurn: (input, settings) => {
      live.settings = settings;
      return session.sendTurn(input, timeoutMs);
    },
    interrupt: () => session.interrupt(),
    dispose: (reason) => session.dispose(reason),
    applySettings: (settings) => {
      live.settings = settings;
    },
  };
}
