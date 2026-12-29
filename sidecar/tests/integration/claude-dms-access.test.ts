import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type ClaudeModeHarness,
  createClaudeModeHarness,
} from "../helpers/claude-mode-harness.js";
import type { TracedClaudeEntry } from "../helpers/provider-fixtures.js";

const CONVERSATION = "conv-dms-access";
const TEST_TIMEOUT_MS = 30_000;

function accessOf(session: TracedClaudeEntry | undefined): string[] {
  return (session?.mcpServers?.dms?.args ?? []).filter((arg) =>
    arg.startsWith("--access="),
  );
}

describe("the access a Claude chat starts its DMS MCP with", () => {
  let harness: ClaudeModeHarness;

  beforeEach(async () => {
    harness = await createClaudeModeHarness({
      tmpPrefix: "dms-assistant-dms-access-",
      conversationId: CONVERSATION,
    });
  });

  afterEach(() => harness.close());

  it(
    "starts the DMS MCP of a Safe chat with Safe access and that of a Code chat with full access (fails a Safe chat whose DMS MCP serves builder_configure_project or builder_delete_resource)",
    async () => {
      harness.startRunner("safe");
      await harness.sendTurn();
      await harness.disposeRunner();
      harness.startRunner("vibe");
      await harness.sendTurn();

      expect(harness.sessions().map(accessOf)).toEqual([
        ["--access=safe"],
        ["--access=full"],
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "restarts the DMS MCP with the new access when the chat flips between Safe and Code, on a query that resumes the conversation (fails a Code chat left on Safe access, or a Safe chat left on full access)",
    async () => {
      harness.startRunner("safe");
      await harness.sendTurn();
      harness.flipTo("vibe");
      await harness.sendTurn();
      harness.flipTo("safe");
      await harness.sendTurn();

      const sessions = harness.sessions();
      expect(sessions.map(accessOf)).toEqual([
        ["--access=safe"],
        ["--access=full"],
        ["--access=safe"],
      ]);
      expect(sessions[2]?.resume).toMatch(/^mock-session-/);
      expect(Object.keys(sessions[2]?.mcpServers ?? {}).sort()).toEqual(
        Object.keys(sessions[0]?.mcpServers ?? {}).sort(),
      );
    },
    TEST_TIMEOUT_MS,
  );
});
