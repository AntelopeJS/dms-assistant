import type { ProviderSession } from "../../agent/provider.js";
import { ACP_MAX_LIVE_SESSIONS } from "../../constants/acp.js";

/**
 * Every live ACP session of the sidecar, oldest first, whichever agent runs
 * it and whichever provider opened it: each holds an agent process and its
 * model connection, so one cap counts them all.
 */
const live = new Set<ProviderSession>();

/** Disposes the oldest live sessions until there is room for one more. */
export function makeRoomForSession(): void {
  for (const oldest of live) {
    if (live.size < ACP_MAX_LIVE_SESSIONS) return;
    live.delete(oldest);
    void oldest.dispose();
  }
}

export function trackLiveSession(session: ProviderSession): void {
  live.add(session);
}

export function forgetLiveSession(session: ProviderSession): void {
  live.delete(session);
}
