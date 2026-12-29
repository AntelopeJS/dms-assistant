import { beforeEach, describe, expect, it } from "vitest";
import { setBuilderAvailable } from "../../src/builder/capability.js";
import { DEFAULT_SETTINGS } from "../../src/constants/settings.js";
import {
  type AppSettings,
  CHAT_MODES,
  type ChatMode,
} from "../../src/state/settings-types.js";
import { useClaudeTurnRunner } from "../helpers/claude-turn-runner.js";

const TEST_TIMEOUT_MS = 30_000;
const GENERATION_MODES = ["safe", "vibe"] as const;

/** The CLI's own name for each mode, which the session must start in. */
const CLI_MODES: Record<ChatMode, string> = {
  normal: "default",
  auto: "auto",
  acceptEdits: "acceptEdits",
  plan: "plan",
};

const CASES = CHAT_MODES.flatMap((mode) =>
  GENERATION_MODES.map((generationMode) => ({ mode, generationMode })),
);

function settingsFor(
  mode: ChatMode,
  generationMode: AppSettings["generationMode"],
): Partial<AppSettings> {
  return {
    defaultModes: { ...DEFAULT_SETTINGS.defaultModes, claude: mode },
    generationMode,
  };
}

describe("the agent's file tools on a project secret file", () => {
  const { runTurn } = useClaudeTurnRunner();

  beforeEach(() => setBuilderAvailable(true));

  function readFile(
    mode: ChatMode,
    generationMode: AppSettings["generationMode"],
    filePath: string,
  ) {
    return runTurn(
      [
        {
          id: "toolu_mock_read_1",
          name: "Read",
          input: { file_path: filePath },
        },
      ],
      { settings: settingsFor(mode, generationMode) },
    );
  }

  it.each(CASES)(
    "refuses a Read of .env through the hook, unasked, in $mode mode with $generationMode generation",
    async ({ mode, generationMode }) => {
      const { sessionMode, tools, prompts } = await readFile(
        mode,
        generationMode,
        ".env",
      );
      expect(sessionMode).toBe(CLI_MODES[mode]);
      expect(tools).toEqual([
        { kind: "tool", name: "Read", decidedBy: "hook", isAllowed: false },
      ]);
      expect(prompts).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it.each(CASES)(
    "lets a Read of the committed .env.example through in $mode mode with $generationMode generation",
    async ({ mode, generationMode }) => {
      const { sessionMode, tools } = await readFile(
        mode,
        generationMode,
        ".env.example",
      );
      expect(sessionMode).toBe(CLI_MODES[mode]);
      expect(tools).toHaveLength(1);
      expect(tools[0]).toMatchObject({ name: "Read", isAllowed: true });
      expect(tools[0]?.decidedBy).not.toBe("hook");
    },
    TEST_TIMEOUT_MS,
  );
});
