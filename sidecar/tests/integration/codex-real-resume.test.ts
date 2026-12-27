import { mkdtemp } from "node:fs/promises";
import { removeCodexFolder } from "../helpers/codex-home.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveCodexInstallation } from "../../src/providers/codex/resolve-binary.js";
import type { FakeModelTurn } from "../helpers/fake-responses.js";
import {
  openRealCodexRun,
  type RealCodexRun,
} from "../helpers/real-codex-harness.js";

const TEST_TIMEOUT_MS = 120_000;
const FIRST_TURN_WORD = "pomegranate-7f3a";
const FIRST_TURN = `remember the word ${FIRST_TURN_WORD}`;
const SECOND_TURN = "what was the word";
const LOST_THREAD_ID = "019a0000-0000-7000-8000-000000000000";

const installation = resolveCodexInstallation();

const saysDone = (): FakeModelTurn => ({ kind: "say", text: "noted" });

describe.skipIf(installation === undefined)(
  "a real Codex app-server across a sidecar restart",
  () => {
    let runs: RealCodexRun[] = [];
    let directory: string | undefined;

    async function sharedDirectory(): Promise<string> {
      directory ??= await mkdtemp(join(tmpdir(), "dms-assistant-resume-"));
      return directory;
    }

    afterEach(async () => {
      for (const run of runs.reverse()) await run.close();
      runs = [];
      if (directory !== undefined) {
        await removeCodexFolder(directory);
        directory = undefined;
      }
    });

    async function open(savedSessionId?: string): Promise<RealCodexRun> {
      const run = await openRealCodexRun(saysDone, () => null, {
        directory: await sharedDirectory(),
        savedSessionId,
      });
      runs.push(run);
      return run;
    }

    async function firstSidecar(): Promise<string> {
      const first = await open();
      await first.runTurn("normal", FIRST_TURN);
      const threadId = first.savedSessionId();
      if (threadId === undefined) throw new Error("no thread id was reported");
      await first.close();
      runs = [];
      return threadId;
    }

    it(
      "resumes the thread the first sidecar saved: the same thread id comes back and turn 2's model request carries turn 1's word (fails an ephemeral thread, a home removed at dispose, or a restart that starts a new thread)",
      async () => {
        const threadId = await firstSidecar();

        const second = await open(threadId);
        await second.runTurn("normal", SECOND_TURN);

        expect(second.savedSessionId()).toBe(threadId);
        const [request] = second.modelRequests();
        expect(request?.body).toContain(FIRST_TURN_WORD);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      "counts each model call of the resumed thread once (fails a report of the usage the app-server repeats when it resumes a thread)",
      async () => {
        const threadId = await firstSidecar();

        const second = await open(threadId);
        await second.runTurn("normal", SECOND_TURN);
        await second.runTurn("normal", SECOND_TURN);

        expect(second.modelRequests()).toHaveLength(2);
        expect(second.tokenUsages()).toHaveLength(2);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      "starts a new thread without the saved id, and its model request does not carry turn 1's word (control: the memory comes from the resume, not from the shared home)",
      async () => {
        const threadId = await firstSidecar();

        const second = await open(undefined);
        await second.runTurn("normal", SECOND_TURN);

        expect(second.savedSessionId()).not.toBe(threadId);
        const [request] = second.modelRequests();
        expect(request?.body).not.toContain(FIRST_TURN_WORD);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      "starts a new thread and runs the turn when the app-server no longer has the saved thread (fails a session that dies on the app-server's resume error)",
      async () => {
        const run = await open(LOST_THREAD_ID);
        await run.runTurn("normal", SECOND_TURN);

        expect(run.savedSessionId()).toEqual(expect.any(String));
        expect(run.savedSessionId()).not.toBe(LOST_THREAD_ID);
        expect(run.modelRequests().length).toBeGreaterThan(0);
      },
      TEST_TIMEOUT_MS,
    );
  },
);
