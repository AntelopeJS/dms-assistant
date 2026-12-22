import { randomUUID } from "node:crypto";
import { Logging } from "@antelopejs/interface-core/logging";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { createSession } from "@antelopejs/interface-dms/auth";
import {
  SessionModel,
  type User,
  UserModel,
} from "@antelopejs/interface-dms/auth/db";
import { TenantMemberModel } from "@antelopejs/interface-dms/db";
import type WebSocket from "ws";
import { z } from "zod";
import {
  type MemberCredentials,
  scheduledCredentials,
} from "../assistant/member-token";
import { holdsAssistantPermission } from "../assistant/permission";
import { type ChannelActor, openBridge } from "../channels/bridge";
import { createHeadlessStream } from "../channels/sse-stream";
import { ANALYST_TOKEN_SCOPE } from "../constants/assistant";
import { CHANNEL_EVENTS, USER_MESSAGE_FRAME_TYPE } from "../constants/channels";
import {
  PROMPTS_LOG_PREFIX,
  RUN_TIMEOUT_MS,
  SCHEDULED_SESSION_AGENT,
} from "../constants/prompts";
import { connectSidecarSocket } from "../lifecycle/sidecar-socket";
import { actorName } from "../routes/actor";

const HELLO_FRAME_TYPE = "hello";
const CHAT_ROLE = "chat";
const RunEndSchema = z.object({
  type: z.enum(["run_done", "run_error"]),
  conversationId: z.string(),
});

/** One claimed occurrence of a schedule, to run as its creator. */
export interface RunJob {
  tenantId: string;
  promptId: string;
  promptName: string;
  text: string;
  creatorId: string;
}

/**
 * How a run ended: a turn that ran, a schedule its creator may no longer run,
 * or a creator whose account no longer exists, whom nothing is said to.
 */
export type RunResult =
  | { kind: "completed" | "failed"; conversationId?: string }
  | { kind: "paused"; reason: "permission_lost" | "member_removed" }
  | { kind: "creator_gone" };

/** What a headless turn needs, injectable for tests. */
export interface TurnDeps {
  connect: () => Promise<WebSocket>;
  timeoutMs: number;
}

const DEFAULT_TURN_DEPS: TurnDeps = {
  connect: connectSidecarSocket,
  timeoutMs: RUN_TIMEOUT_MS,
};

function runEndOf(
  data: string,
  conversationId: string,
): "completed" | "failed" | undefined {
  if (!data.includes(conversationId)) return undefined;
  try {
    const frame = RunEndSchema.safeParse(JSON.parse(data));
    if (!frame.success || frame.data.conversationId !== conversationId) {
      return undefined;
    }
    return frame.data.type === "run_done" ? "completed" : "failed";
  } catch {
    return undefined;
  }
}

/** The actor a scheduled turn runs as: its creator, in Analyst, read-only and unattended. */
function scheduledActor(user: User, tenantId: string): ChannelActor {
  return {
    userId: user._id,
    name: actorName(user),
    tenantId,
    isOwner: user.owner === true,
    modes: ["analyst"],
    runPolicy: { maxScope: ANALYST_TOKEN_SCOPE, isUnattended: true },
  };
}

/**
 * Runs the prompt as one turn of a new conversation over a sidecar socket of
 * its own, bridged to a stream nobody reads, and settles once the sidecar
 * reports that conversation's turn done or failed, the socket closes, the
 * timeout passes or `signal` aborts. The bridge is closed before it settles,
 * which revokes every token it was given.
 */
export async function runHeadlessTurn(
  job: Pick<RunJob, "promptId" | "promptName" | "text">,
  actor: ChannelActor,
  credentials: MemberCredentials,
  signal: AbortSignal,
  deps: TurnDeps = DEFAULT_TURN_DEPS,
): Promise<Extract<RunResult, { kind: "completed" | "failed" }>> {
  let socket: WebSocket;
  try {
    socket = await deps.connect();
  } catch {
    return { kind: "failed" };
  }
  const conversationId = randomUUID();
  return new Promise((resolve) => {
    let isSettled = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (kind: "completed" | "failed"): void => {
      if (isSettled) return;
      isSettled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      bridge.close();
      resolve({ kind, conversationId });
    };
    const onAbort = (): void => finish("failed");
    const stream = createHeadlessStream((eventName, data) => {
      if (eventName === CHANNEL_EVENTS.SIDECAR_DOWN) finish("failed");
      if (eventName !== CHANNEL_EVENTS.FRAME) return;
      const ended = runEndOf(data, conversationId);
      if (ended !== undefined) finish(ended);
    });
    const bridge = openBridge({
      actor,
      credentials,
      socket,
      stream,
      onOpened: () => undefined,
      onClosed: () => undefined,
    });
    timer = setTimeout(() => finish("failed"), deps.timeoutMs);
    timer.unref();
    if (signal.aborted) {
      finish("failed");
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    const frames = [
      { type: HELLO_FRAME_TYPE, role: CHAT_ROLE, conversationId },
      {
        type: USER_MESSAGE_FRAME_TYPE,
        conversationId,
        content: job.text,
        origin: {
          kind: "scheduled",
          promptId: job.promptId,
          promptName: job.promptName,
        },
      },
    ];
    void (async () => {
      for (const frame of frames) {
        const isSent = await bridge.forwardFromBackend(
          Buffer.from(JSON.stringify(frame)),
        );
        if (!isSent) {
          finish("failed");
          return;
        }
      }
    })();
  });
}

function creatorExists(job: RunJob): Promise<boolean> {
  return GetModel(UserModel)
    .get(job.creatorId)
    .then((user) => user !== undefined);
}

async function creatorOf(
  job: RunJob,
): Promise<User | Extract<RunResult, { kind: "paused" | "creator_gone" }>> {
  const user = await GetModel(UserModel).get(job.creatorId);
  if (user === undefined) return { kind: "creator_gone" };
  const member = await GetModel(TenantMemberModel, job.tenantId).getByUser(
    job.creatorId,
  );
  if (member === undefined) return { kind: "paused", reason: "member_removed" };
  return user;
}

/**
 * Runs one claimed occurrence: checks its creator's account still exists
 * (else answers `creator_gone`) and that they are still a member holding the
 * assistant permission (else answers the pause the schedule needs), then
 * makes a sign-in session for the run, checks the account again, runs the turn
 * on read-only member tokens bound to it, and deletes the session once the
 * turn ended. No turn starts once `signal` aborted.
 */
export async function runScheduledPrompt(
  job: RunJob,
  signal: AbortSignal,
): Promise<RunResult> {
  const user = await creatorOf(job);
  if ("kind" in user) return user;
  if (!(await holdsAssistantPermission(user, job.tenantId))) {
    return { kind: "paused", reason: "permission_lost" };
  }
  if (signal.aborted) return { kind: "failed" };
  const sessions = GetModel(SessionModel);
  const sessionId = await createSession(
    sessions,
    user._id,
    SCHEDULED_SESSION_AGENT,
    "",
  );
  try {
    if (!(await creatorExists(job))) return { kind: "creator_gone" };
    return await runHeadlessTurn(
      job,
      scheduledActor(user, job.tenantId),
      scheduledCredentials(
        { userId: user._id, tenantId: job.tenantId },
        sessionId,
      ),
      signal,
    );
  } finally {
    await sessions.delete(sessionId).catch((error: unknown) => {
      Logging.Warn(
        `${PROMPTS_LOG_PREFIX} could not delete a scheduled run's session:`,
        error,
      );
    });
  }
}
