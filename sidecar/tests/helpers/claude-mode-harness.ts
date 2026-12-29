import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgentRunner, createAgentRunner } from "../../src/agent/runner.js";
import { setBuilderAvailable } from "../../src/builder/capability.js";
import { UNKNOWN_PAGE_PATH } from "../../src/constants/host-state.js";
import { DEFAULT_SETTINGS } from "../../src/constants/settings.js";
import { createClaudeProvider } from "../../src/providers/claude/provider.js";
import type {
  AppSettings,
  GenerationMode,
} from "../../src/state/settings-types.js";
import {
  CLAUDE_FIXTURE,
  readClaudeTrace,
  traceInto,
  type TracedClaudeEntry,
} from "./provider-fixtures.js";

const TURN_TIMEOUT_MS = 10_000;

export interface ClaudeModeHarness {
  startRunner: (generationMode: GenerationMode) => void;
  disposeRunner: () => Promise<void>;
  sendTurn: () => Promise<void>;
  flipTo: (generationMode: GenerationMode) => void;
  sessions: () => TracedClaudeEntry[];
  close: () => Promise<void>;
}

/** A Claude runner wired to a trace file, for tests that switch generation mode between turns. */
export async function createClaudeModeHarness(options: {
  tmpPrefix: string;
  conversationId: string;
  initialMode?: GenerationMode;
}): Promise<ClaudeModeHarness> {
  const dir = await mkdtemp(join(tmpdir(), options.tmpPrefix));
  const traceFile = join(dir, "trace.jsonl");
  CLAUDE_FIXTURE.use("simple");
  traceInto(CLAUDE_FIXTURE.name, traceFile);
  setBuilderAvailable(true);

  let runner: AgentRunner | undefined;
  let settings: AppSettings = { ...DEFAULT_SETTINGS };

  const startRunner = (generationMode: GenerationMode): void => {
    settings = { ...DEFAULT_SETTINGS, generationMode };
    runner = createAgentRunner(
      createClaudeProvider({ timeoutMs: TURN_TIMEOUT_MS }),
      { settings },
    );
  };

  if (options.initialMode !== undefined) {
    startRunner(options.initialMode);
  }

  return {
    startRunner,
    disposeRunner: async () => {
      await runner?.dispose();
      runner = undefined;
    },
    sendTurn: async () => {
      if (runner === undefined) throw new Error("no runner");
      for await (const _event of runner.start("go", {
        conversationId: options.conversationId,
        hostProjectRoot: dir,
        getCurrentPage: () => ({ path: UNKNOWN_PAGE_PATH }),
      })) {
      }
    },
    flipTo: (generationMode) => {
      settings = { ...settings, generationMode };
      runner?.applySettings(settings);
    },
    sessions: () =>
      readClaudeTrace(traceFile).filter((entry) => entry.kind === "session"),
    close: async () => {
      await runner?.dispose();
      runner = undefined;
      setBuilderAvailable(false);
      CLAUDE_FIXTURE.reset();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
