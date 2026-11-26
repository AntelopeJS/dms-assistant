import { Logging } from "@antelopejs/interface-core/logging";
import type WebSocket from "ws";
import { z } from "zod";
import type { MemberCredentials } from "../assistant/member-token";
import { ANALYST_TOKEN_REFRESH_LEAD_MS } from "../constants/assistant";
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

/**
 * Issues a member token at the start of every turn and sends it to the
 * sidecar as a frame only the backend may send, then issues a fresh one
 * before the last expires for as long as the stream stays open. The tokens
 * never leave the backend and its sidecar; closing the stream revokes them.
 */
export function relayCredentials(
  socket: WebSocket,
  credentials: MemberCredentials | undefined,
): CredentialRelay {
  if (credentials === undefined) return NO_RELAY;
  const issued = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let isOpen = true;

  async function refresh(): Promise<void> {
    if (!isOpen || credentials === undefined) return;
    try {
      const { token, expiresAt } = await credentials.issue();
      if (!isOpen) {
        await credentials.revoke(token);
        return;
      }
      issued.add(token);
      socket.send(
        JSON.stringify({
          type: MEMBER_TOKEN_FRAME_TYPE,
          token,
          expiresAt: expiresAt.toISOString(),
        }),
      );
      clearTimeout(timer);
      timer = setTimeout(
        () => void refresh(),
        Math.max(
          0,
          expiresAt.getTime() - Date.now() - ANALYST_TOKEN_REFRESH_LEAD_MS,
        ),
      );
      timer.unref();
    } catch (error) {
      Logging.Warn(
        `${SIDECAR_LOG_PREFIX} could not issue Analyst's member token:`,
        error,
      );
    }
  }

  return {
    beforeForward: (message) =>
      startsTurn(message) ? refresh() : Promise.resolve(),
    close() {
      isOpen = false;
      clearTimeout(timer);
      for (const token of issued)
        void credentials.revoke(token).catch(() => undefined);
      issued.clear();
    },
  };
}
