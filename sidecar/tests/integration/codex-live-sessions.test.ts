import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunnerEvent } from "../../src/agent/runner-events.js";
import { CODEX_MAX_LIVE_SESSIONS } from "../../src/constants/codex.js";
import { UNKNOWN_PAGE_PATH } from "../../src/constants/host-state.js";
import { readFirstPid, readRecordedPids } from "../helpers/codex-pids.js";
import {
  CODEX_FIXTURE,
  codexScript,
  readCodexTrace,
  traceCodexInto,
} from "../helpers/provider-fixtures.js";
import { buildRunner, type RunnerHandle } from "../helpers/provider-runner.js";

const TEST_TIMEOUT_MS = 30_000;
/** Keeps the first turn running while the others open and end. */
const SLOW_FRAME_MS = "150";
/** Leaves time to press Stop between the answer to a request and the first frame of its turn. */
const LATE_START_MS = "500";
const STOP_REQUESTS = ["turn/interrupt", "thread/backgroundTerminals/clean"];

function lastTwoRequests(trace: string) {
  return readCodexTrace(trace)
    .map((entry) => entry.method)
    .slice(-2);
}

describe("the app-servers of several conversations", () => {
  let dir: string;
  let stateDir: string;
  let handle: RunnerHandle;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "dms-assistant-codex-live-"));
    stateDir = join(dir, ".state");
    CODEX_FIXTURE.use("simple");
    handle = buildRunner("codex", { stateDir });
  });

  afterEach(async () => {
    await handle.dispose();
    CODEX_FIXTURE.reset();
    await rm(dir, { recursive: true, force: true });
  });

  async function runTurn(
    conversationId: string,
    onEvent: (event: RunnerEvent) => Promise<void> = () => Promise.resolve(),
    savedSessionId?: string,
  ): Promise<RunnerEvent | undefined> {
    let last: RunnerEvent | undefined;
    for await (const event of handle.runner.start("go", {
      conversationId,
      hostProjectRoot: dir,
      getCurrentPage: () => ({ path: UNKNOWN_PAGE_PATH }),
      savedSessionId,
    })) {
      last = event;
      await onEvent(event);
    }
    return last;
  }

  it(
    "answers the message that follows an app-server's death between two turns (fails a session kept on a dead process, which refuses every message)",
    async () => {
      await runTurn("conv-1");
      process.kill(await readFirstPid(stateDir), "SIGKILL");
      await vi.waitFor(async () =>
        expect(await readRecordedPids(stateDir)).toEqual([]),
      );
      expect(await runTurn("conv-1")).toEqual({ type: "done" });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "leaves a running turn alone when more conversations open than the cap (fails an eviction that ends the oldest conversation's turn)",
    async () => {
      process.env.MOCK_CODEX_DELAY_MS = SLOW_FRAME_MS;
      let isCrowded = false;
      const last = await runTurn("conv-running", async () => {
        if (isCrowded) return;
        isCrowded = true;
        delete process.env.MOCK_CODEX_DELAY_MS;
        for (let i = 0; i < CODEX_MAX_LIVE_SESSIONS; i++) {
          await runTurn(`conv-${i}`);
        }
      });
      expect(last).toEqual({ type: "done" });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "runs a resumed conversation on Codex's own default when no model is chosen (fails a thread that stays on the model of its last turn)",
    async () => {
      const trace = join(dir, "trace.jsonl");
      traceCodexInto(trace);
      process.env.MOCK_CODEX_RESUMED_MODEL = "mock-large";
      await runTurn("conv-1", undefined, "saved-thread");
      const turn = readCodexTrace(trace).find(
        (entry) => entry.method === "turn/start",
      );
      expect(turn?.params?.collaborationMode?.settings.model).toBe(
        "mock-small",
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "stops a turn whose Stop came before Codex reported it started, and keeps its app-server (fails a Stop dropped there, or sent before Codex accepts one)",
    async () => {
      const trace = join(dir, "trace.jsonl");
      traceCodexInto(trace);
      process.env.MOCK_CODEX_DELAY_MS = LATE_START_MS;
      const turn = runTurn("conv-1");
      await vi.waitFor(() =>
        expect(readCodexTrace(trace).at(-1)?.method).toBe("turn/start"),
      );
      const pids = await readRecordedPids(stateDir);
      handle.runner.interruptSession("conv-1");
      expect(await turn).toEqual({ type: "done" });
      await vi.waitFor(() =>
        expect(lastTwoRequests(trace)).toEqual(STOP_REQUESTS),
      );
      expect(await readRecordedPids(stateDir)).toEqual(pids);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "ends the commands of a stopped turn with it (fails a Stop that leaves an approved command running)",
    async () => {
      const trace = join(dir, "trace.jsonl");
      traceCodexInto(trace);
      process.env.MOCK_CODEX_SCRIPT = codexScript("long-reasoning.jsonl");
      let isStopped = false;
      await runTurn("conv-1", () => {
        if (!isStopped) handle.runner.interruptSession("conv-1");
        isStopped = true;
        return Promise.resolve();
      });
      await vi.waitFor(() =>
        expect(lastTwoRequests(trace)).toEqual(STOP_REQUESTS),
      );
    },
    TEST_TIMEOUT_MS,
  );
});
