import { describe, expect, it } from "vitest";
import { buildAnalystSessionOptions } from "../../src/providers/claude/analyst-options.js";
import { createWriteGroups } from "../../src/providers/claude/write-group.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";

async function analystCanUseTool() {
  const options = await buildAnalystSessionOptions(
    {
      timeoutMs: 1000,
      moduleRoots: [],
      skillDirs: [],
      buildOptions: buildAnalystSessionOptions,
      profile: "analyst",
    },
    {
      conversationId: "conv-1",
      hostProjectRoot: "/tmp/host",
      getCurrentPage: () => ({ path: "/" }),
      settings: TURN_SETTINGS,
      onDisposed: () => {},
    },
    { settings: TURN_SETTINGS },
    createWriteGroups(),
    new AbortController(),
  );
  const { canUseTool } = options;
  if (canUseTool === undefined) throw new Error("no canUseTool");
  return (toolName: string) =>
    canUseTool(
      toolName,
      {},
      {
        signal: new AbortController().signal,
        toolUseID: "call-1",
        requestId: "request-1",
      },
    );
}

describe("an Analyst session's tools on Claude", () => {
  it("runs a DMS tool its own server mirrors, such as execute_action, as Codex does: a fixed list of data tools would refuse it", async () => {
    const canUse = await analystCanUseTool();
    expect(await canUse("mcp__dms-assistant__execute_action")).toMatchObject({
      behavior: "allow",
    });
  });

  it("refuses a Builder chat tool, a DMS MCP tool and a built-in tool", async () => {
    const canUse = await analystCanUseTool();
    for (const name of [
      "mcp__dms-assistant__get_current_page",
      "mcp__dms__builder_delete_page",
      "Bash",
    ]) {
      expect(await canUse(name)).toMatchObject({ behavior: "deny" });
    }
  });
});
