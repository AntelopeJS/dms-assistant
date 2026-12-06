import { Logging } from "@antelopejs/interface-core/logging";
import type WebSocket from "ws";
import { z } from "zod";
import type { MemberCredentials } from "../assistant/member-token";
import {
  MEMBER_TOKEN_FRAME_TYPE,
  TURN_START_FRAME_TYPES,
} from "../constants/channels";
import { SIDECAR_LOG_PREFIX } from "../constants/sidecar";

const TypedFrameSchema = z.object({ type: z.string() });
const TURN_START_SPELLINGS = TURN_START_FRAME_TYPES.map((type) =>
  Buffer.from(type),
);

/** Hands the sidecar the member tokens one stream's turns read data with. */
export interface CredentialRelay {
  /** Sends a fresh token ahead of a browser frame that starts a turn. */
  beforeForward(message: Buffer): Promise<void>;
  /** Stops refreshing and revokes every token the stream was given. */
  close(): void;
}

function startsTurn(message: Buffer): boolean {
  if (!TURN_START_SPELLINGS.some((type) => message.includes(type))) {
    return false;
  }
  try {
    const frame = TypedFrameSchema.safeParse(
      JSON.parse(message.toString("utf8")),
    );
    return (
      frame.success &&
      TURN_START_FRAME_TYPES.some((type) => type === frame.data.type)
    );
  } catch {
    return false;
  }
}

const NO_RELAY: CredentialRelay = {
  beforeForward: () => Promise.resolve(),
  close: () => undefined,
};

/** The tokens kept live: the current one, and the one it replaced while calls made with it finish. */
const LIVE_TOKENS = 2;

/**
 * Issues a member token at the start of every turn and sends it to the
 * sidecar as a frame only the backend may send, then a fresh one before the
 * last expires, until no turn has started for a token's lifetime: the next
 * turn issues one again. Only the current token and the one it replaced stay
 * live; older ones, and every one on close, are revoked. The tokens never
 * leave the backend and its sidecar.
 */
export function relayCredentials(
  socket: WebSocket,
  credentials: MemberCredentials | undefined,
): CredentialRelay {
  if (credentials === undefined) return NO_RELAY;
  const live: string[] = [];
  let timer: NodeJS.Timeout | undefined;
  let lastTurnAt = 0;
  let isOpen = true;

  function revoke(token: string): void {
    void credentials?.revoke(token).catch(() => undefined);
  }

  function schedule(credentials: MemberCredentials, expiresAt: Date): void {
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        if (Date.now() - lastTurnAt < credentials.idleMs) void refresh();
      },
      Math.max(0, expiresAt.getTime() - Date.now() - credentials.refreshLeadMs),
    );
    timer.unref();
  }

  async function refresh(): Promise<void> {
    if (!isOpen || credentials === undefined) return;
    try {
      const { token, expiresAt } = await credentials.issue();
      if (!isOpen) {
        revoke(token);
        return;
      }
      socket.send(
        JSON.stringify({
          type: MEMBER_TOKEN_FRAME_TYPE,
          token,
          expiresAt: expiresAt.toISOString(),
        }),
      );
      live.push(token);
      for (const old of live.splice(
        0,
        Math.max(0, live.length - LIVE_TOKENS),
      )) {
        revoke(old);
      }
      schedule(credentials, expiresAt);
    } catch (error) {
      Logging.Warn(
        `${SIDECAR_LOG_PREFIX} could not issue Analyst's member token:`,
        error,
      );
    }
  }

  return {
    beforeForward(message) {
      if (!startsTurn(message)) return Promise.resolve();
      lastTurnAt = Date.now();
      return refresh();
    },
    close() {
      isOpen = false;
      clearTimeout(timer);
      for (const token of live.splice(0)) revoke(token);
    },
  };
}
