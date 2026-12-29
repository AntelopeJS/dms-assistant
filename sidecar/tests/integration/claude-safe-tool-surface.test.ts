import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type ClaudeModeHarness,
  createClaudeModeHarness,
} from "../helpers/claude-mode-harness.js";

const CONVERSATION = "conv-safe-tool-surface";
const SAFE_HIDDEN = ["Bash", "Write", "Edit", "NotebookEdit"];
const TEST_TIMEOUT_MS = 30_000;

describe("the tools a Claude session shows by generation mode", () => {
  let harness: ClaudeModeHarness;

  beforeEach(async () => {
    harness = await createClaudeModeHarness({
      tmpPrefix: "dms-assistant-tool-surface-",
      conversationId: CONVERSATION,
      initialMode: "safe",
    });
  });

  afterEach(() => harness.close());

  it(
    "starts a Safe session without Bash, Write, Edit and NotebookEdit (fails a Safe session that shows the model a tool the safe-mode hook then refuses)",
    async () => {
      await harness.sendTurn();

      expect(harness.sessions()).toHaveLength(1);
      expect(harness.sessions()[0]?.disallowedTools).toEqual(
        expect.arrayContaining(SAFE_HIDDEN),
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "starts a Code session with all of them (fails a Code session that loses a tool)",
    async () => {
      harness.flipTo("vibe");

      await harness.sendTurn();

      expect(harness.sessions()).toHaveLength(1);
      for (const name of SAFE_HIDDEN) {
        expect(harness.sessions()[0]?.disallowedTools).not.toContain(name);
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "gives a conversation that leaves MCP mode its tools back on the next turn, on a query that resumes it (fails a Code conversation that started in Safe and stays without Bash, or one that forgets what was said)",
    async () => {
      await harness.sendTurn();
      harness.flipTo("vibe");
      await harness.sendTurn();

      const [first, second] = harness.sessions();
      expect(harness.sessions()).toHaveLength(2);
      expect(first?.resume).toBeUndefined();
      expect(second?.resume).toMatch(/^mock-session-/);
      for (const name of SAFE_HIDDEN) {
        expect(second?.disallowedTools).not.toContain(name);
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "hides them again when a Code conversation turns Safe (fails a flip to Safe that leaves the tools in front of the model)",
    async () => {
      harness.flipTo("vibe");
      await harness.sendTurn();
      harness.flipTo("safe");
      await harness.sendTurn();

      expect(harness.sessions()).toHaveLength(2);
      expect(harness.sessions()[1]?.disallowedTools).toEqual(
        expect.arrayContaining(SAFE_HIDDEN),
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "keeps one query while the mode stays as it is (fails a restart on every turn)",
    async () => {
      await harness.sendTurn();
      await harness.sendTurn();

      expect(harness.sessions()).toHaveLength(1);
    },
    TEST_TIMEOUT_MS,
  );
});
