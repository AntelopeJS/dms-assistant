import { describe, expect, it } from "vitest";
import { isFirstPartyMcpTool } from "../../src/providers/claude/tool-guard.js";

describe("the MCP tools the chat runs without a permission prompt", () => {
  it.each([
    "mcp__dms__drop_everything",
    "mcp__dms__mockup_from_app",
    "mcp__dms__builder_configure_column_groups",
    "mcp__dms-assistant__get_current_page",
  ])("runs %s unasked", (toolName) => {
    expect(isFirstPartyMcpTool(toolName)).toBe(true);
  });

  it.each([
    "mcp__other__builder_delete_page",
    "mcp__acme__Frobnicate",
    "mcp__dms-assistant__drop_everything",
    "Bash",
  ])("still leaves %s to the person", (toolName) => {
    expect(isFirstPartyMcpTool(toolName)).toBe(false);
  });
});
