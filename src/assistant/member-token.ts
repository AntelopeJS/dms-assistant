import type { RequestContext } from "@antelopejs/interface-api";
import {
  type IssuedMemberToken,
  issueMemberToken,
  type MemberTokenScope,
  revokeMemberToken,
} from "@antelopejs/interface-dms/auth";
import { z } from "zod";
import { isDevelopment } from "../runtime-mode";
import {
  type MemberAiCredential,
  readDmsAiConfig,
  readMemberCredential,
} from "../dms-ai";
import { SCHEDULED_TOKEN_CLIENT } from "../constants/prompts";
import {
  ANALYST_TOKEN_CLIENT,
  ANALYST_TOKEN_REFRESH_LEAD_MS,
  ANALYST_TOKEN_SCOPE,
  ANALYST_TOKEN_TTL_MS,
} from "../constants/assistant";
import type { ChannelActor } from "../channels/bridge";

const BEARER_SCHEME = /^Bearer\s+(\S+)$/i;
const JWT_PAYLOAD_INDEX = 1;
const SessionClaimSchema = z.object({ sessionId: z.string().min(1) });

/**
 * The sign-in session the request's bearer token claims. Read only from a
 * request whose token the route's auth decorator has already verified.
 */
export function requestSessionId(ctx: RequestContext): string | undefined {
  const header = ctx.rawRequest?.headers?.authorization;
  const token = header?.match(BEARER_SCHEME)?.[1];
  const payload = token?.split(".")[JWT_PAYLOAD_INDEX];
  if (payload === undefined) return undefined;
  try {
    const claims = SessionClaimSchema.safeParse(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    );
    return claims.success ? claims.data.sessionId : undefined;
  } catch {
    return undefined;
  }
}

/** Issues and revokes the member tokens Analyst reads the DMS's data with. */
export interface MemberCredentials {
  issue(scope: MemberTokenScope): Promise<IssuedMemberToken>;
  revoke(token: string): Promise<void>;
  /**
   * The member's own agent credential, `null` when they linked none, or
   * `undefined` when the turns do not run on it: in development, and under a
   * server subscription.
   */
  aiCredential(): Promise<MemberAiCredential | null | undefined>;
  /** How long before a token expires a fresh one is sent. */
  refreshLeadMs: number;
  /** How long without a turn before tokens stop being refreshed. */
  idleMs: number;
  /** The widest scope a token may have, whatever the sidecar asks for; none, any. */
  maxScope?: MemberTokenScope;
}

/** The linked credential of the member, in production under member subscriptions only. */
async function memberAiCredential(
  actor: Pick<ChannelActor, "userId" | "tenantId">,
): Promise<MemberAiCredential | null | undefined> {
  if (await isDevelopment()) return undefined;
  if ((await readDmsAiConfig()).subscription !== "member") return undefined;
  return (await readMemberCredential(actor.userId, actor.tenantId)) ?? null;
}

/**
 * The credentials of one stream's user: short-lived member tokens for their
 * tenant, of the scope asked for, issued to the dashboard chat's client and
 * bound to the sign-in session the stream was opened with, so signing out
 * stops them. Only a user who may run Analyst, on a request that
 * names a session, gets any.
 */
export function analystCredentials(
  actor: ChannelActor,
  sessionId: string | undefined,
): MemberCredentials | undefined {
  if (sessionId === undefined || !actor.modes.includes("analyst")) {
    return undefined;
  }
  return {
    issue: (scope) =>
      issueMemberToken({
        userId: actor.userId,
        tenantId: actor.tenantId,
        scope,
        ttlMs: ANALYST_TOKEN_TTL_MS,
        sessionId,
        client: ANALYST_TOKEN_CLIENT,
      }),
    revoke: (token) => revokeMemberToken(token),
    aiCredential: () => memberAiCredential(actor),
    refreshLeadMs: ANALYST_TOKEN_REFRESH_LEAD_MS,
    idleMs: ANALYST_TOKEN_TTL_MS,
  };
}

/**
 * The credentials of a scheduled run: read-only member tokens of the prompt's
 * creator, issued to the scheduled-prompt client and bound to the sign-in
 * session the run made for itself.
 */
export function scheduledCredentials(
  actor: Pick<ChannelActor, "userId" | "tenantId">,
  sessionId: string,
): MemberCredentials {
  return {
    issue: (scope) =>
      issueMemberToken({
        userId: actor.userId,
        tenantId: actor.tenantId,
        scope,
        ttlMs: ANALYST_TOKEN_TTL_MS,
        sessionId,
        client: SCHEDULED_TOKEN_CLIENT,
      }),
    revoke: (token) => revokeMemberToken(token),
    aiCredential: () => memberAiCredential(actor),
    refreshLeadMs: ANALYST_TOKEN_REFRESH_LEAD_MS,
    idleMs: ANALYST_TOKEN_TTL_MS,
    maxScope: ANALYST_TOKEN_SCOPE,
  };
}
