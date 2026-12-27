import type { ProviderSessionContext } from "../../agent/provider.js";
import {
  CODEX_LOG_PREFIX,
  CODEX_THREAD_RESUME_FAILED_MESSAGE,
  CODEX_THREAD_RESUME_METHOD,
  CODEX_THREAD_START_METHOD,
} from "../../constants/codex.js";
import type { AssistantMode } from "../../state/assistant-mode.js";
import { buildThreadInstructions, CODEX_THREAD_POLICY } from "./config.js";
import type { CodexModelOption } from "./model-catalog.js";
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
  | "cwd"
  | "approvalPolicy"
  | "permissions"
  | "baseInstructions"
  | "developerInstructions"
> & {
  threadId: string;
  /** The app-server answers with the thread alone, not its turns. */
  excludeTurns: boolean;
};

interface OpenedThread {
  threadId: string;
  /** The model Codex picks by itself, for a turn whose settings name none. */
  startingModel: string;
}

async function startThread(
  process: CodexProcess,
  ctx: ProviderSessionContext,
  profile: AssistantMode | undefined,
): Promise<OpenedThread> {
  const started = await process.client.requestDecoded(
    threadStartResponseSchema,
    CODEX_THREAD_START_METHOD,
    {
      cwd: ctx.hostProjectRoot,
      ...CODEX_THREAD_POLICY,
      ...buildThreadInstructions(ctx.settings, profile),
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
  profile: AssistantMode | undefined,
  catalog: readonly CodexModelOption[],
): Promise<OpenedThread> {
  const resumed = await process.client.requestDecoded(
    threadStartResponseSchema,
    CODEX_THREAD_RESUME_METHOD,
    {
      threadId,
      cwd: ctx.hostProjectRoot,
      ...CODEX_THREAD_POLICY,
      ...buildThreadInstructions(ctx.settings, profile),
      excludeTurns: true,
    } satisfies ThreadResumeParams,
    HANDSHAKE,
  );
  const codexDefault = catalog.find((entry) => entry.isDefault)?.id;
  return {
    threadId: resumed.thread.id,
    startingModel: codexDefault ?? resumed.model,
  };
}

/**
 * Opens the conversation's thread. The thread is kept on disk, in the
 * conversation's own Codex home, so a later sidecar resumes it: with a saved
 * thread id the session opens on that thread, and a thread the app-server no
 * longer has starts a new one. The thread's id is reported once it is open.
 * `profile` names an Analyst thread, which runs on the Analyst prompt. A resumed
 * thread answers with the model of its last turn, so its default is read from
 * the `catalog`.
 */
export async function openThread(
  process: CodexProcess,
  ctx: ProviderSessionContext,
  profile: AssistantMode | undefined,
  catalog: readonly CodexModelOption[],
): Promise<OpenedThread> {
  const thread = await openThreadOnce(process, ctx, profile, catalog);
  ctx.onSessionSaved?.(thread.threadId);
  return thread;
}

async function openThreadOnce(
  process: CodexProcess,
  ctx: ProviderSessionContext,
  profile: AssistantMode | undefined,
  catalog: readonly CodexModelOption[],
): Promise<OpenedThread> {
  if (ctx.savedSessionId === undefined) {
    return startThread(process, ctx, profile);
  }
  try {
    return await resumeThread(
      process,
      ctx,
      ctx.savedSessionId,
      profile,
      catalog,
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(
      `${CODEX_LOG_PREFIX} ${CODEX_THREAD_RESUME_FAILED_MESSAGE} ${reason}`,
    );
    return startThread(process, ctx, profile);
  }
}
