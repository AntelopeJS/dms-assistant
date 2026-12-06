import { describe, expect, it } from "vitest";
import type { ToolDecision } from "../../src/agent/provider.js";
import { buildAnalystSessionOptions } from "../../src/providers/claude/analyst-options.js";
import { createWriteGroups } from "../../src/providers/claude/write-group.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";

async function analystCanUseTool(
  decisions: ToolDecision[] = [],
  isMemberConfirmed: (toolName: string) => boolean = () => false,
) {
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
      onToolDecision: (decision) => decisions.push(decision),
      isMemberConfirmed,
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

  it("records no read_auto for a tool the member confirms, such as execute_action, and read_auto for a read-only one: a session that logged every mirrored tool as read_auto would audit a write as a read", async () => {
    const decisions: ToolDecision[] = [];
    const canUse = await analystCanUseTool(
      decisions,
      (toolName) => toolName === "mcp__dms-assistant__execute_action",
    );
    await canUse("mcp__dms-assistant__execute_action");
    await canUse("mcp__dms-assistant__data_read_rows");
    expect(decisions).toEqual([
      {
        callId: "call-1",
        toolName: "mcp__dms-assistant__data_read_rows",
        allowedBy: "read_auto",
      },
    ]);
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
