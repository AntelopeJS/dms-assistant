import type { ProviderSessionContext } from "../../agent/provider.js";
import {
  CODEX_LOG_PREFIX,
  CODEX_THREAD_RESUME_FAILED_MESSAGE,
  CODEX_THREAD_RESUME_METHOD,
  CODEX_THREAD_START_METHOD,
} from "../../constants/codex.js";
import { buildDeveloperInstructions, CODEX_THREAD_POLICY } from "./config.js";
import type { CodexProcess } from "./process.js";
import { HANDSHAKE } from "./handshake.js";
import type { v2 } from "./protocol/index.js";
import { threadStartResponseSchema } from "./skills.js";

/**
 * What `thread/resume` takes of the params the sidecar sets. The app-server's
 * own type is not generated: its `history` field pulls in types the generator
 * cannot merge.
 */
type ThreadResumeParams = Pick<
  v2.ThreadStartParams,
  "cwd" | "approvalPolicy" | "permissions" | "developerInstructions"
> & {
  threadId: string;
  /** The app-server answers with the thread alone, not its turns. */
  excludeTurns: boolean;
};

interface OpenedThread {
  threadId: string;
  startingModel: string;
}

async function startThread(
  process: CodexProcess,
  ctx: ProviderSessionContext,
): Promise<OpenedThread> {
  const started = await process.client.requestDecoded(
    threadStartResponseSchema,
    CODEX_THREAD_START_METHOD,
    {
      cwd: ctx.hostProjectRoot,
      ...CODEX_THREAD_POLICY,
      developerInstructions: buildDeveloperInstructions(ctx.settings),
      ephemeral: false,
    } satisfies v2.ThreadStartParams,
    HANDSHAKE,
  );
  return { threadId: started.thread.id, startingModel: started.model };
}

async function resumeThread(
  process: CodexProcess,
  ctx: ProviderSessionContext,
  threadId: string,
): Promise<OpenedThread> {
  const resumed = await process.client.requestDecoded(
    threadStartResponseSchema,
    CODEX_THREAD_RESUME_METHOD,
    {
      threadId,
      cwd: ctx.hostProjectRoot,
      ...CODEX_THREAD_POLICY,
      developerInstructions: buildDeveloperInstructions(ctx.settings),
      excludeTurns: true,
    } satisfies ThreadResumeParams,
    HANDSHAKE,
  );
  return { threadId: resumed.thread.id, startingModel: resumed.model };
}

/**
 * Opens the conversation's thread. The thread is kept on disk, in the
 * conversation's own Codex home, so a later sidecar resumes it: with a saved
 * thread id the session opens on that thread, and a thread the app-server no
 * longer has starts a new one. The thread's id is reported once it is open.
 */
export async function openThread(
  process: CodexProcess,
  ctx: ProviderSessionContext,
): Promise<OpenedThread> {
  const thread = await openThreadOnce(process, ctx);
  ctx.onSessionSaved?.(thread.threadId);
  return thread;
}

async function openThreadOnce(
  process: CodexProcess,
  ctx: ProviderSessionContext,
): Promise<OpenedThread> {
  if (ctx.savedSessionId === undefined) return startThread(process, ctx);
  try {
    return await resumeThread(process, ctx, ctx.savedSessionId);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(
      `${CODEX_LOG_PREFIX} ${CODEX_THREAD_RESUME_FAILED_MESSAGE} ${reason}`,
    );
    return startThread(process, ctx);
  }
}
