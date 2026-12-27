import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { ProviderSession } from "../../src/agent/provider.js";
import { type AgentRunner, createAgentRunner } from "../../src/agent/runner.js";
import { UNKNOWN_PAGE_PATH } from "../../src/constants/host-state.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";
import {
  createMcpHttpRegistry,
  type McpHttpRegistry,
} from "../../src/mcp/http-binding.js";
import { buildInertMcpDeps } from "../helpers/provider-runner.js";
import {
  codexHomeFor,
  removeCodexHome,
} from "../../src/providers/codex/home.js";
import { reapOrphanCodexProcesses } from "../../src/providers/codex/process.js";
import {
  type CodexProviderOptions,
  createCodexProvider,
} from "../../src/providers/codex/provider.js";
import { useCodexNamedNode } from "../helpers/codex-named-node.js";
import { isRunning, TEST_STOP_GRACES } from "../helpers/processes.js";
import {
  CODEX_FIXTURE,
  codexFailOn,
  codexOnSigterm,
} from "../helpers/provider-fixtures.js";
import {
  readFirstPid,
  readPidRecords,
  readRecordedPids,
} from "../helpers/codex-pids.js";

const TEST_TIMEOUT_MS = 30_000;
/**
 * One process per conversation, capped: opening past the cap disposes the
 * oldest rather than piling up model connections.
 */
const LIVE_SESSION_CAP = 4;
const SETTLE_MS = 400;
const STRAY_HOME = "conv-life-stray";
const REFUSED_PID_PATTERN = /\(pid (\d+)\)/;
/**
 * Windows stops an app-server through taskkill, which a stub of `process.kill`
 * cannot hold back, so no orphan can be made to outlive its termination there.
 */
const CAN_STUB_TERMINATION = process.platform !== "win32";

function refusedPid(failure: string): number {
  const match = REFUSED_PID_PATTERN.exec(failure);
  if (match?.[1] === undefined) throw new Error(`no pid in ${failure}`);
  return Number(match[1]);
}

async function failureOf(work: Promise<ProviderSession>): Promise<string> {
  try {
    await work;
  } catch (error) {
    return String(error);
  }
  throw new Error("the session was expected to fail to start");
}

async function settle(): Promise<void> {
  await new Promise((done) => setTimeout(done, SETTLE_MS));
}

function killIfRunning(pid: number): void {
  if (isRunning(pid)) process.kill(pid, "SIGKILL");
}

let dir: string;
let stateDir: string;
let registry: McpHttpRegistry | undefined;
const opened: ProviderSession[] = [];
const teardowns: Promise<void>[] = [];

function requireRegistry(): McpHttpRegistry {
  if (registry === undefined) throw new Error("no provider was built");
  return registry;
}

function buildProvider() {
  registry = createMcpHttpRegistry();
  const options: CodexProviderOptions = {
    settings: TURN_SETTINGS,
    stateDir,
    mcpHttpRegistry: registry,
    createMcpDeps: buildInertMcpDeps,
    getMcpUrl: () => "http://127.0.0.1:1/mcp",
    stopGraces: TEST_STOP_GRACES,
  };
  return createCodexProvider(options);
}

async function open(
  provider: ReturnType<typeof buildProvider>,
  conversationId: string,
): Promise<ProviderSession> {
  const session = await provider.createSession({
    conversationId,
    hostProjectRoot: dir,
    getCurrentPage: () => ({ path: UNKNOWN_PAGE_PATH }),
    settings: TURN_SETTINGS,
    onDisposed: (disposal) => teardowns.push(disposal),
  });
  opened.push(session);
  return session;
}

/** Runs one turn to its end; draining the events is what opens the session and runs it. */
async function runTurn(
  runner: AgentRunner,
  conversationId: string,
): Promise<void> {
  for await (const _ of runner.start("hello", {
    conversationId,
    hostProjectRoot: dir,
    getCurrentPage: () => ({ path: UNKNOWN_PAGE_PATH }),
  })) {
  }
}

function readPids(): Promise<number[]> {
  return readRecordedPids(stateDir);
}

async function leaveOrphan(conversationId: string): Promise<number> {
  const session = await open(buildProvider(), conversationId);
  const pid = await readFirstPid(stateDir);
  opened.splice(opened.indexOf(session), 1);
  return pid;
}

async function leaveHome(conversationId: string): Promise<string> {
  const home = codexHomeFor(stateDir, conversationId);
  await mkdir(home, { recursive: true });
  await writeFile(join(home, "auth.json"), "{}");
  return home;
}

function leaveStrayHome(): Promise<string> {
  return leaveHome(STRAY_HOME);
}

function registerDisposalCases(): void {
  it(
    "kills the app-server but keeps its home when a conversation is disposed, and removeCodexHome drops it (fails a dispose that removes the home a saved thread lives in)",
    async () => {
      const session = await open(buildProvider(), "conv-life-1");
      const pid = await readFirstPid(stateDir);
      expect(isRunning(pid)).toBe(true);

      await session.dispose();
      expect(await readPids()).toEqual([]);
      expect(isRunning(pid)).toBe(false);
      const home = codexHomeFor(stateDir, "conv-life-1");
      expect(existsSync(home)).toBe(true);

      await removeCodexHome(stateDir, "conv-life-1");
      expect(existsSync(home)).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "leaves nothing running once every session is disposed",
    async () => {
      const provider = buildProvider();
      await open(provider, "conv-life-a");
      await open(provider, "conv-life-b");
      const pids = await readPids();
      expect(pids).toHaveLength(2);

      await Promise.all(opened.splice(0).map((session) => session.dispose()));
      expect(await readPids()).toEqual([]);
      for (const pid of pids) expect(isRunning(pid)).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "reaps a process a previous sidecar left behind and every home left on disk but a kept conversation's (fails a reap that removes the home of a saved thread, or keeps an unsaved one)",
    async () => {
      const pid = await leaveOrphan("conv-life-orphan");
      const home = codexHomeFor(stateDir, "conv-life-orphan");
      const stray = await leaveStrayHome();
      const kept = await leaveHome("conv-life-kept");
      expect(isRunning(pid)).toBe(true);
      expect(existsSync(home)).toBe(true);

      const reaped = await reapOrphanCodexProcesses(
        stateDir,
        ["conv-life-kept"],
        TEST_STOP_GRACES,
      );
      await settle();
      expect(reaped).toContain(pid);
      expect(isRunning(pid)).toBe(false);
      expect(await readPids()).toEqual([]);
      expect(existsSync(home)).toBe(false);
      expect(existsSync(stray)).toBe(false);
      expect(existsSync(kept)).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );

  it.runIf(CAN_STUB_TERMINATION)(
    "keeps the home, and the record, of an orphan that outlives its termination",
    async () => {
      const pid = await leaveOrphan("conv-life-survivor");
      const home = codexHomeFor(stateDir, "conv-life-survivor");
      const stray = await leaveStrayHome();
      vi.spyOn(process, "kill").mockImplementation(() => true);
      try {
        await reapOrphanCodexProcesses(stateDir, [], TEST_STOP_GRACES);
        expect(isRunning(pid)).toBe(true);
        expect(existsSync(home)).toBe(true);
        expect(existsSync(stray)).toBe(false);
        expect(await readPidRecords(stateDir)).toEqual([{ pid, home }]);
      } finally {
        vi.restoreAllMocks();
        killIfRunning(pid);
        await vi.waitFor(async () => expect(await readPids()).toEqual([]));
      }
    },
    TEST_TIMEOUT_MS,
  );
}

function registerFailureAndCapCases(): void {
  it(
    "releases the app-server and its MCP binding when the session fails to start",
    async () => {
      codexFailOn("thread/start");
      const provider = buildProvider();
      const release = vi.spyOn(requireRegistry(), "release");
      const failure = await failureOf(open(provider, "conv-life-failed"));
      const pid = refusedPid(failure);

      expect(isRunning(pid)).toBe(false);
      expect(await readPids()).toEqual([]);
      expect(release).toHaveBeenLastCalledWith("conv-life-failed");
      expect(release).toHaveBeenCalledTimes(2);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "caps live conversations, disposing the oldest first",
    async () => {
      const provider = buildProvider();
      for (let i = 0; i < LIVE_SESSION_CAP; i++) {
        await open(provider, `conv-life-cap-${i}`);
      }
      expect(await readPids()).toHaveLength(LIVE_SESSION_CAP);

      await open(provider, "conv-life-cap-extra");
      await Promise.all(teardowns);
      expect(await readPids()).toHaveLength(LIVE_SESSION_CAP);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "waits, on the runner's dispose, for an evicted app-server that is still stopping",
    async () => {
      CODEX_FIXTURE.use("simple");
      const runner = createAgentRunner(buildProvider(), {
        settings: TURN_SETTINGS,
      });
      codexOnSigterm("ignore");
      await runTurn(runner, "conv-life-run-0");
      const [stubborn] = await readPids();
      codexOnSigterm("die");
      for (let i = 1; i <= LIVE_SESSION_CAP; i++) {
        await runTurn(runner, `conv-life-run-${i}`);
      }

      await runner.dispose();
      expect(isRunning(stubborn)).toBe(false);
      expect(await readPids()).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
}

describe("codex process lifecycle", () => {
  let restoreNode: () => void;

  beforeAll(() => {
    restoreNode = useCodexNamedNode();
  });

  afterAll(() => {
    restoreNode();
  });

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "dms-assistant-life-"));
    stateDir = join(dir, ".state");
    CODEX_FIXTURE.use("plain");
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(opened.splice(0).map((session) => session.dispose()));
    await Promise.all(teardowns.splice(0));
    await registry?.dispose();
    registry = undefined;
    CODEX_FIXTURE.reset();
    await rm(dir, { recursive: true, force: true });
  });

  registerDisposalCases();

  registerFailureAndCapCases();
});
