import { describe, expect, it } from "vitest";
import { buildAcpHandler, request } from "../helpers/acp-permission-harness.js";
import { settings as acpSettings } from "../helpers/codex-permission-harness.js";

describe("ACP permission answers for the MCP calls Gemini CLI names", () => {
  it("runs only the chat's own question unasked among the MCP calls Gemini CLI names (fails a handler that trusts the tool's name whatever its server, or a DMS call whose arguments Gemini does not send)", async () => {
    const asked = async (server: string, tool: string): Promise<number> => {
      const { handler, requestPermission } = buildAcpHandler(
        acpSettings({ mode: "normal" }),
      );
      await handler.handle(
        request({
          kind: "other",
          title: `${tool}(questions: [1 item])`,
          _meta: {
            "gemini-cli": { mcp: { server_name: server, tool_name: tool } },
          },
        }),
      );
      return requestPermission.mock.calls.length;
    };
    expect(await asked("dms-assistant", "ask_question")).toBe(0);
    expect(await asked("github", "ask_question")).toBe(1);
    expect(await asked("dms", "builder_delete_page")).toBe(1);
  });
});
