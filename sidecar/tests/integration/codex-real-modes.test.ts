import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { removeCodexFolder } from "../helpers/codex-home.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CODEX_HOME_DIR_NAME } from "../../src/constants/codex.js";
import {
  forgetCodexModels,
  readCodexModels,
} from "../../src/providers/codex/module.js";
import { resolveCodexInstallation } from "../../src/providers/codex/resolve-binary.js";
import {
  CHOSEN_EFFORT,
  CHOSEN_MODEL,
  openRealCodexRun,
  type RealCodexRun,
  WRITTEN_TEXT,
  writes,
  writesTheFile,
} from "../helpers/real-codex-harness.js";

const TEST_TIMEOUT_MS = 120_000;
const WRITTEN = `${WRITTEN_TEXT}\n`;
const PLAN_MODE_TEXT = "# Plan Mode (Conversational)";
const PLAN_ENDED_TEXT =
  "Any previous instructions for other modes (e.g. Plan mode) are no longer active.";

const installation = resolveCodexInstallation();
const failsOnWindowsWithoutCodexSandbox =
  process.platform === "win32" ? it.fails : it;

describe.skipIf(installation === undefined)(
  "real Codex app-server, driven through the provider",
  () => {
    let run: RealCodexRun | undefined;

    afterEach(async () => {
      await run?.close();
      run = undefined;
      forgetCodexModels();
    });

    async function open(): Promise<RealCodexRun> {
      run = await openRealCodexRun(writesTheFile);
      return run;
    }

    it(
      "lists a catalog from its own models without any request to the model endpoint: every model has an effort and a default among them, and exactly one model is the default, and no app-server home is left once it is read (fails a reader that hard-codes the models, one that needs the ChatGPT sign-in, or one whose home, with its copy of the project's instructions, outlives the read)",
      async () => {
        const directory = await mkdtemp(
          join(tmpdir(), "dms-assistant-catalog-"),
        );
        try {
          forgetCodexModels();
          const models = await readCodexModels(
            {
              stateDir: join(directory, ".state"),
              hostProjectRoot: directory,
              moduleRoots: [],
            },
            () => "http://127.0.0.1:1/mcp",
          );
          expect(models.length).toBeGreaterThan(0);
          for (const model of models) {
            expect(model.efforts.length, model.id).toBeGreaterThan(0);
            expect(
              model.efforts.filter(
                (entry) => entry.effort === model.defaultEffort,
              ),
              model.id,
            ).toHaveLength(1);
          }
          expect(models.filter((model) => model.isDefault)).toHaveLength(1);
          expect(models.map((model) => model.id)).toContain(CHOSEN_MODEL);
          expect(
            await readdir(join(directory, ".state", CODEX_HOME_DIR_NAME)),
          ).toEqual([]);
        } finally {
          await removeCodexFolder(directory);
        }
      },
      TEST_TIMEOUT_MS,
    );

    failsOnWindowsWithoutCodexSandbox.each(["acceptEdits", "auto"] as const)(
      "writes the file in %s with no permission prompt, after the checkpoint and before the file exists (fails a handler that still prompts, or one that answers before the checkpoint)",
      async (mode) => {
        const current = await open();
        await current.runTurn(mode);
        expect(current.writtenText()).toBe(WRITTEN);
        expect(current.prompts()).toBe(0);
        expect(current.fileAtCheckpoint()).toEqual([false]);
      },
      TEST_TIMEOUT_MS,
    );

    failsOnWindowsWithoutCodexSandbox(
      "prompts once in Ask first before it writes the same file (fails a handler that approves in every mode)",
      async () => {
        const current = await open();
        await current.runTurn("normal");
        expect(current.prompts()).toBe(1);
        expect(current.writtenText()).toBe(WRITTEN);
        expect(current.fileAtCheckpoint()).toEqual([false]);
      },
      TEST_TIMEOUT_MS,
    );

    failsOnWindowsWithoutCodexSandbox(
      "prompts once in Accept edits before it writes a file outside the project, and writes it only once the person approved (fails a handler that approves a file change wherever it lands)",
      async () => {
        const outside = await mkdtemp(join(tmpdir(), "dms-assistant-outside-"));
        try {
          const target = join(outside, "dotfile-rc");
          run = await openRealCodexRun(writes(target));
          await run.runTurn("acceptEdits");
          expect(run.prompts()).toBe(1);
          expect(await readFile(target, "utf8")).toBe(WRITTEN);
          expect(run.fileAtCheckpoint()).toEqual([false]);
        } finally {
          await rm(outside, { recursive: true, force: true });
        }
      },
      TEST_TIMEOUT_MS,
    );

    it(
      "runs Plan mode as Codex's plan: its instructions reach the model on the chosen model and effort, and a write it tries anyway is declined without a prompt (fails a provider that sends no collaboration mode, one that drops the chosen model or effort, or a guard that lets the write through)",
      async () => {
        const current = await open();
        await current.runTurn("plan");
        const [request] = current.modelRequests();
        expect(request?.body).toContain(PLAN_MODE_TEXT);
        expect(request?.model).toBe(CHOSEN_MODEL);
        expect(request?.effort).toBe(CHOSEN_EFFORT);
        expect(current.prompts()).toBe(0);
        expect(current.fileAtCheckpoint()).toEqual([]);
        expect(current.writtenText()).toBeUndefined();
      },
      TEST_TIMEOUT_MS,
    );

    failsOnWindowsWithoutCodexSandbox(
      "leaves Codex's plan mode behind on the next turn: the default mode's instructions follow, and the edit is approved (fails a provider that sends the collaboration mode on Plan turns only, which leaves the thread planning)",
      async () => {
        const current = await open();
        await current.runTurn("plan");
        const planCalls = current.modelRequests().length;
        await current.runTurn("acceptEdits");
        const [afterPlan] = current.modelRequests().slice(planCalls);
        expect(afterPlan?.body).toContain(PLAN_ENDED_TEXT);
        expect(current.prompts()).toBe(0);
        expect(current.writtenText()).toBe(WRITTEN);
      },
      TEST_TIMEOUT_MS,
    );
  },
);
