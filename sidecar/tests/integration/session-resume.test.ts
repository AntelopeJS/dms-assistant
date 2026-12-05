import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type WebSocket from "ws";
import { z } from "zod";
import { setBuilderAvailable } from "../../src/builder/capability.js";
import { codexHomeFor } from "../../src/providers/codex/home.js";
import type { ProviderName, SavedSession } from "../../src/state/types.js";
import {
  CLAUDE_FIXTURE,
  CODEX_FIXTURE,
  codexFailOn,
  type ProviderFixture,
  readClaudeTrace,
  readCodexTrace,
  traceClaudeInto,
  traceCodexInto,
} from "../helpers/provider-fixtures.js";
import {
  createCollector,
  openChat,
  sendHello,
  sendUserMessage,
  sendWire,
  startWsHarness,
  STATE_FILE,
  type WsHarness,
} from "../helpers/ws-harness.js";

const CONVERSATION = "conv-resume-1";
const WAIT_MS = 10_000;
const TEST_TIMEOUT_MS = 30_000;
const CLAUDE_SCRIPT_SESSION =
  "mock-session-00000000-0000-0000-0000-000000000000";
const CODEX_THREAD = "01a0aa51-9104-70d2-ad8d-a7f5b74f8795";

let harnesses: WsHarness[] = [];
let sockets: WebSocket[] = [];
let traceDir: string | undefined;

beforeAll(() => {
  setBuilderAvailable(false);
});

afterEach(async () => {
  for (const socket of sockets) socket.close();
  sockets = [];
  for (const running of harnesses.reverse()) await running.close();
  harnesses = [];
  CLAUDE_FIXTURE.reset();
  CODEX_FIXTURE.reset();
  if (traceDir !== undefined) {
    await rm(traceDir, { recursive: true, force: true });
    traceDir = undefined;
  }
});

async function traceFile(): Promise<string> {
  traceDir ??= await mkdtemp(join(tmpdir(), "session-resume-trace-"));
  return join(traceDir, "trace.jsonl");
}

async function armTrace(provider: ProviderName): Promise<string> {
  const file = await traceFile();
  if (provider === "claude") traceClaudeInto(file);
  else traceCodexInto(file);
  return file;
}

function savedSessionOf(running: WsHarness, id = CONVERSATION) {
  return running.conversationStore.get(id)?.savedSession;
}

async function start(
  fixture: ProviderFixture,
  options: { resumeDir?: string; saved?: SavedSession } = {},
): Promise<WsHarness> {
  const storedState =
    options.saved === undefined
      ? undefined
      : JSON.stringify({
          conversations: {
            [CONVERSATION]: {
              messages: [],
              createdAtMs: 1,
              updatedAtMs: 1,
              savedSession: options.saved,
            },
          },
        });
  const running = await startWsHarness({
    provider: fixture.name,
    resumeDir: options.resumeDir,
    storedState,
  });
  harnesses.push(running);
  return running;
}

/** One finished turn of the conversation, on a socket that is closed after it. */
async function runTurn(running: WsHarness): Promise<void> {
  const socket = await openChat(running.port);
  const frames = createCollector(socket, WAIT_MS);
  sendHello(socket, CONVERSATION);
  sendUserMessage(socket, CONVERSATION, "list the files");
  await frames.next((msg) => msg.type === "run_done");
  socket.close();
}

async function deleteConversation(running: WsHarness): Promise<void> {
  const socket = await openChat(running.port);
  sockets.push(socket);
  sendHello(socket, CONVERSATION);
  sendWire(socket, {
    type: "delete_conversation",
    conversationId: CONVERSATION,
  });
  await createCollector(socket, WAIT_MS).next(
    (msg) => msg.type === "conversation_list",
  );
}

async function eventually(check: () => boolean): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("condition never held");
    await new Promise((done) => setTimeout(done, 25));
  }
}

const STORED_STATE = z.object({
  conversations: z.record(z.string(), z.looseObject({})),
});

/** The conversation as `state.json` holds it once the pending write is flushed. */
async function storedConversation(running: WsHarness) {
  await running.conversationStore.flush();
  const raw = await readFile(join(running.tmpDir, STATE_FILE), "utf8");
  return STORED_STATE.parse(JSON.parse(raw)).conversations[CONVERSATION];
}

describe("a Claude conversation across a sidecar restart", () => {
  it(
    "resumes the CLI session the first sidecar saved (fails a session that opens with no resume, or one that keeps its id only in memory)",
    async () => {
      CLAUDE_FIXTURE.use("simple");
      const trace = await armTrace("claude");
      const first = await start(CLAUDE_FIXTURE);
      await runTurn(first);
      await first.stop();

      expect(await storedConversation(first)).toMatchObject({
        savedSession: { provider: "claude", id: CLAUDE_SCRIPT_SESSION },
      });
      const second = await start(CLAUDE_FIXTURE, { resumeDir: first.tmpDir });
      await runTurn(second);

      const sessions = readClaudeTrace(trace).filter(
        (entry) => entry.kind === "session",
      );
      expect(sessions.map((entry) => entry.resume)).toEqual([
        undefined,
        CLAUDE_SCRIPT_SESSION,
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "starts a fresh session when the CLI no longer has the saved one (fails a resume of an id the CLI does not know, which fails the turn)",
    async () => {
      CLAUDE_FIXTURE.use("simple");
      const trace = await armTrace("claude");
      const running = await start(CLAUDE_FIXTURE, {
        saved: { provider: "claude", id: "session-the-cli-lost" },
      });
      await runTurn(running);

      const sessions = readClaudeTrace(trace).filter(
        (entry) => entry.kind === "session",
      );
      expect(sessions.map((entry) => entry.resume)).toEqual([undefined]);
      expect(savedSessionOf(running)).toEqual({
        provider: "claude",
        assistant: "builder",
        id: CLAUDE_SCRIPT_SESSION,
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "does not hand a Codex thread id to Claude, and overwrites it with its own session (fails a slot read without its provider)",
    async () => {
      CLAUDE_FIXTURE.use("simple");
      const trace = await armTrace("claude");
      const running = await start(CLAUDE_FIXTURE, {
        saved: { provider: "codex", id: CODEX_THREAD },
      });
      await runTurn(running);

      const sessions = readClaudeTrace(trace).filter(
        (entry) => entry.kind === "session",
      );
      expect(sessions.map((entry) => entry.resume)).toEqual([undefined]);
      expect(savedSessionOf(running)).toEqual({
        provider: "claude",
        assistant: "builder",
        id: CLAUDE_SCRIPT_SESSION,
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "deletes the CLI session with the conversation (fails a delete that leaves the session on the CLI's disk)",
    async () => {
      CLAUDE_FIXTURE.use("simple");
      const trace = await armTrace("claude");
      const running = await start(CLAUDE_FIXTURE);
      await runTurn(running);
      expect(savedSessionOf(running)?.id).toBe(CLAUDE_SCRIPT_SESSION);

      await deleteConversation(running);

      await eventually(() =>
        readClaudeTrace(trace).some((entry) => entry.kind === "delete_session"),
      );
      expect(
        readClaudeTrace(trace).filter(
          (entry) => entry.kind === "delete_session",
        ),
      ).toEqual([{ kind: "delete_session", sessionId: CLAUDE_SCRIPT_SESSION }]);
      expect(running.conversationStore.get(CONVERSATION)).toBeNull();
      expect(await storedConversation(running)).toBeUndefined();
    },
    TEST_TIMEOUT_MS,
  );
});

describe("a conversation that changes mode across a sidecar restart", () => {
  it(
    "opens a new session when the conversation moved to Analyst after its Builder session was saved (fails an Analyst turn that resumes Builder's session, or the reverse)",
    async () => {
      CLAUDE_FIXTURE.use("simple");
      const trace = await armTrace("claude");
      const first = await start(CLAUDE_FIXTURE);
      await runTurn(first);
      await first.stop();
      const second = await start(CLAUDE_FIXTURE, { resumeDir: first.tmpDir });
      const socket = await openChat(second.port);
      sockets.push(socket);
      sendHello(socket, CONVERSATION);
      sendWire(socket, {
        type: "set_conversation_mode",
        conversationId: CONVERSATION,
        assistant: "analyst",
      });
      await runTurn(second);

      const sessions = readClaudeTrace(trace).filter(
        (entry) => entry.kind === "session",
      );
      expect(sessions.map((entry) => entry.resume)).toEqual([
        undefined,
        undefined,
      ]);
      expect(savedSessionOf(second)).toMatchObject({
        provider: "claude",
        assistant: "analyst",
      });
    },
    TEST_TIMEOUT_MS,
  );
});

describe("a Codex conversation across a sidecar restart", () => {
  it(
    "starts a persistent thread, keeps its home through the restart and resumes it (fails an ephemeral thread, a home removed at dispose or reap, or a restart that starts a new thread)",
    async () => {
      CODEX_FIXTURE.use("simple");
      const trace = await armTrace("codex");
      const first = await start(CODEX_FIXTURE);
      await runTurn(first);
      await first.stop();
      const home = codexHomeFor(join(first.tmpDir, ".state"), CONVERSATION);

      expect(await storedConversation(first)).toMatchObject({
        savedSession: { provider: "codex", id: CODEX_THREAD },
      });
      expect(existsSync(home)).toBe(true);
      const second = await start(CODEX_FIXTURE, { resumeDir: first.tmpDir });
      expect(existsSync(home)).toBe(true);
      await runTurn(second);

      const threadRequests = readCodexTrace(trace).filter((entry) =>
        ["thread/start", "thread/resume"].includes(entry.method ?? ""),
      );
      expect(
        threadRequests.map((entry) => [
          entry.method,
          entry.params?.ephemeral,
          entry.params?.threadId,
        ]),
      ).toEqual([
        ["thread/start", false, undefined],
        ["thread/resume", undefined, CODEX_THREAD],
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "starts a new thread when the saved one cannot be resumed (fails a session that dies with the resume error)",
    async () => {
      CODEX_FIXTURE.use("simple");
      codexFailOn("thread/resume");
      const trace = await armTrace("codex");
      const running = await start(CODEX_FIXTURE, {
        saved: { provider: "codex", id: "thread-the-app-server-lost" },
      });
      await runTurn(running);

      expect(
        readCodexTrace(trace)
          .map((entry) => entry.method)
          .filter((method) => method?.startsWith("thread/") === true),
      ).toEqual(["thread/resume", "thread/start"]);
      expect(savedSessionOf(running)).toEqual({
        provider: "codex",
        assistant: "builder",
        id: CODEX_THREAD,
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "does not hand a Claude session id to Codex (fails a slot read without its provider)",
    async () => {
      CODEX_FIXTURE.use("simple");
      const trace = await armTrace("codex");
      const running = await start(CODEX_FIXTURE, {
        saved: { provider: "claude", id: CLAUDE_SCRIPT_SESSION },
      });
      await runTurn(running);

      expect(
        readCodexTrace(trace)
          .map((entry) => entry.method)
          .filter((method) => method?.startsWith("thread/") === true),
      ).toEqual(["thread/start"]);
      expect(savedSessionOf(running)).toEqual({
        provider: "codex",
        assistant: "builder",
        id: CODEX_THREAD,
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "removes the conversation's home when it is deleted (fails a delete that leaves the thread's rollout on disk)",
    async () => {
      CODEX_FIXTURE.use("simple");
      const running = await start(CODEX_FIXTURE);
      await runTurn(running);
      const home = codexHomeFor(join(running.tmpDir, ".state"), CONVERSATION);
      expect(existsSync(home)).toBe(true);

      await deleteConversation(running);

      await eventually(() => !existsSync(home));
      expect(running.conversationStore.get(CONVERSATION)).toBeNull();
    },
    TEST_TIMEOUT_MS,
  );
});
