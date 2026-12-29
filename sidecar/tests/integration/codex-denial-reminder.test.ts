import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setBuilderAvailable } from "../../src/builder/capability.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";
import {
  type CodexSessionHandle,
  openCodexSession,
} from "../helpers/provider-runner.js";
import type { TurnSettings } from "../../src/state/settings-types.js";
import {
  CODEX_FIXTURE,
  codexTurns,
  readCodexTrace,
  traceCodexInto,
} from "../helpers/provider-fixtures.js";

const TEST_TIMEOUT_MS = 30_000;
const CONVERSATION = "conv-denial";
const DENIED_DUMP = "recette-3-command-denied.jsonl";
const TURN_START = "turn/start";
/**
 * CODEX_DENIAL_REMINDER_THRESHOLD is 2, so the third turn is the first to carry
 * the reminder.
 */
const TURNS = 3;

const SAFE_SETTINGS: TurnSettings = {
  ...TURN_SETTINGS,
  generationMode: "safe",
};

function turnTexts(trace: ReturnType<typeof readCodexTrace>): string[] {
  return trace
    .filter((entry) => entry.method === TURN_START)
    .map((entry) => {
      const input = entry.params?.input ?? [];
      return input
        .filter((part) => part.type === "text")
        .map((part) => part.text ?? "")
        .join("\n");
    });
}

describe("codex denial reminder", () => {
  let dir: string;
  let handle: CodexSessionHandle | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "dms-assistant-denial-"));
    setBuilderAvailable(true);
    CODEX_FIXTURE.use("permission");
  });

  afterEach(async () => {
    await handle?.dispose();
    handle = undefined;
    CODEX_FIXTURE.reset();
    setBuilderAvailable(false);
    await rm(dir, { recursive: true, force: true });
  });

  it(
    "tells the agent it is looping only once it has been refused twice",
    async () => {
      const trace = join(dir, "trace.jsonl");
      traceCodexInto(trace);
      process.env.MOCK_CODEX_SCRIPT = codexTurns(
        ...Array<string>(TURNS).fill(DENIED_DUMP),
      );
      handle = await openCodexSession({
        conversationId: CONVERSATION,
        hostProjectRoot: dir,
        settings: SAFE_SETTINGS,
      });

      for (let turn = 0; turn < TURNS; turn++) {
        for await (const _event of handle.session.runTurn(
          { text: `write the file, attempt ${turn}`, attachments: [] },
          SAFE_SETTINGS,
        )) {
        }
      }

      const [first, second, third] = turnTexts(readCodexTrace(trace));
      expect(first).not.toContain("times in a row");
      expect(second).not.toContain("times in a row");
      expect(third).toContain("refused 2 times in a row");
    },
    TEST_TIMEOUT_MS,
  );
});
