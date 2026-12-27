import type { AgentSession } from "../../agent/session.js";
import { ACP_MAX_LIVE_SESSIONS } from "../../constants/acp.js";

/**
 * Every live ACP session of the sidecar, oldest first, whichever agent runs
 * it and whichever provider opened it: each holds an agent process and its
 * model connection, so one cap counts them all.
 */
const live = new Set<AgentSession>();

/**
 * Disposes the oldest live sessions until there is room for one more. A session
 * whose turn runs keeps its process, whoever asks for one.
 */
export function makeRoomForSession(): void {
  for (const oldest of live) {
    if (live.size < ACP_MAX_LIVE_SESSIONS) return;
    if (!oldest.isIdle()) continue;
    live.delete(oldest);
    void oldest.dispose();
  }
}

export function trackLiveSession(session: AgentSession): void {
  live.add(session);
}

export function forgetLiveSession(session: AgentSession): void {
  live.delete(session);
}
