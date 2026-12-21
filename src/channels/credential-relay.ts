import { Logging } from "@antelopejs/interface-core/logging";
import type { MemberTokenScope } from "@antelopejs/interface-dms/auth";
import type WebSocket from "ws";
import { z } from "zod";
import type { MemberCredentials } from "../assistant/member-token";
import {
  ANALYST_ACT_TOKEN_SCOPE,
  ANALYST_TOKEN_SCOPE,
} from "../constants/assistant";
import {
  MEMBER_AI_CREDENTIAL_FRAME_TYPE,
  MEMBER_TOKEN_FRAME_TYPE,
  MEMBER_TOKEN_REQUEST_FRAME_TYPE,
  TURN_START_FRAME_TYPES,
} from "../constants/channels";
import { SIDECAR_LOG_PREFIX } from "../constants/sidecar";
import type { MemberAiCredential } from "../dms-ai";

const TypedFrameSchema = z.object({ type: z.string() });
const TURN_START_SPELLINGS = TURN_START_FRAME_TYPES.map((type) =>
  Buffer.from(type),
);
const TokenRequestSchema = z.object({
  type: z.literal(MEMBER_TOKEN_REQUEST_FRAME_TYPE),
  scope: z
    .enum([ANALYST_TOKEN_SCOPE, ANALYST_ACT_TOKEN_SCOPE])
    .optional()
    .catch(undefined),
});

/** A sidecar frame asking for tokens, with the scope it asks for when it names a known one. */
interface TokenRequest {
  scope?: MemberTokenScope;
}

/** Hands the sidecar the member tokens one stream's turns read data with, and the member's own agent credential. */
export interface CredentialRelay {
  /**
   * Sends the stream's first token, once the sidecar knows its user, so it
   * learns before any turn whether the DMS serves them its action tools. It
   * is not renewed until a turn starts.
   */
  start(): void;
  /** Sends a fresh token ahead of a browser frame that starts a turn. */
  beforeForward(message: Buffer): Promise<void>;
  /**
   * Takes a sidecar frame asking for tokens of another scope: from then on
   * the stream's tokens have that scope, and a fresh one is sent at once. A
   * request naming no known scope changes nothing. True when the frame was
   * such a request, which is not the browser's.
   */
  fromSidecar(frame: string): boolean;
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

function tokenRequestOf(frame: string): TokenRequest | undefined {
  if (!frame.includes(MEMBER_TOKEN_REQUEST_FRAME_TYPE)) return undefined;
  try {
    return TokenRequestSchema.safeParse(JSON.parse(frame)).data;
  } catch {
    return undefined;
  }
}

const NO_RELAY: CredentialRelay = {
  start: () => undefined,
  beforeForward: () => Promise.resolve(),
  fromSidecar: (frame) => tokenRequestOf(frame) !== undefined,
  close: () => undefined,
};

/** The tokens kept live: the current one, and the one it replaced while calls made with it finish. */
const LIVE_TOKENS = 2;

/** The scope asked for, narrowed to read when the credentials stop at read. */
function clampScope(
  asked: MemberTokenScope,
  maxScope: MemberTokenScope | undefined,
): MemberTokenScope {
  return maxScope === ANALYST_TOKEN_SCOPE ? ANALYST_TOKEN_SCOPE : asked;
}

/**
 * Issues a member token when the stream opens and at the start of every turn,
 * and sends it to the sidecar as a frame only the backend may send, with its
 * scope, then a fresh one before the last expires, until no turn has started
 * for a token's lifetime: the next turn issues one again. Tokens only read
 * until the sidecar asks for the scope the DMS's action tools need, and read
 * again once it asks for that; a request above the credentials' `maxScope`
 * changes nothing. Only the current token and the one it replaced stay live;
 * older ones, and every one on close, are revoked. The tokens never leave the
 * backend and its sidecar. Where the stream's turns run on the member's own
 * agent credential, it is sent beside each token, `null` when they linked none
 * or it cannot be read, so a turn never runs on a credential it was not given;
 * the secret is logged nowhere.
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
  let scope: MemberTokenScope = ANALYST_TOKEN_SCOPE;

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
      const issuedScope = scope;
      const { token, expiresAt } = await credentials.issue(issuedScope);
      if (!isOpen) {
        revoke(token);
        return;
      }
      socket.send(
        JSON.stringify({
          type: MEMBER_TOKEN_FRAME_TYPE,
          token,
          scope: issuedScope,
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

  async function sendAiCredential(): Promise<void> {
    if (credentials === undefined) return;
    let credential: MemberAiCredential | null | undefined;
    try {
      credential = await credentials.aiCredential();
    } catch {
      Logging.Warn(
        `${SIDECAR_LOG_PREFIX} could not read the member's agent credential`,
      );
      credential = null;
    }
    if (credential === undefined || !isOpen) return;
    socket.send(
      JSON.stringify({ type: MEMBER_AI_CREDENTIAL_FRAME_TYPE, credential }),
    );
  }

  return {
    start() {
      void refresh();
      void sendAiCredential();
    },
    async beforeForward(message) {
      if (!startsTurn(message)) return;
      lastTurnAt = Date.now();
      await Promise.all([refresh(), sendAiCredential()]);
    },
    fromSidecar(frame) {
      const asked = tokenRequestOf(frame);
      if (asked === undefined) return false;
      if (asked.scope === undefined) return true;
      const granted = clampScope(asked.scope, credentials?.maxScope);
      if (granted !== asked.scope) return true;
      scope = granted;
      void refresh();
      return true;
    },
    close() {
      isOpen = false;
      clearTimeout(timer);
      for (const token of live.splice(0)) revoke(token);
    },
  };
}
