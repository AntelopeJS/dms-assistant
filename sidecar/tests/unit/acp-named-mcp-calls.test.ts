import { describe, expect, it } from "vitest";
import {
  ACP_ALLOW_OPTION,
  buildAcpHandler,
  pickedOf,
  request,
} from "../helpers/acp-permission-harness.js";
import { settings as acpSettings } from "../helpers/codex-permission-harness.js";

/** What Gemini CLI asks before it calls `tool` of `server`: no arguments, but those its title carries. */
function geminiCall(server: string, tool: string, title = `${tool}(ref: /a)`) {
  return request({
    kind: "other",
    title,
    _meta: { "gemini-cli": { mcp: { server_name: server, tool_name: tool } } },
  });
}

function geminiHandler(alwaysAskBlockRemoval = true) {
  return buildAcpHandler(
    acpSettings({ mode: "normal", alwaysAskBlockRemoval }),
    undefined,
    false,
  );
}

async function cardsFor(
  asked: ReturnType<typeof request>,
  handler = geminiHandler(),
): Promise<number> {
  await handler.handler.handle(asked);
  return handler.requestPermission.mock.calls.length;
}

describe("ACP permission answers for the MCP calls Gemini CLI names", () => {
  it.each([
    ["dms", "typecheck", "read_auto"],
    ["dms", "builder_catalog", "read_auto"],
    ["dms-assistant", "get_current_page", "read_auto"],
    ["dms-assistant", "ask_question", "read_auto"],
  ])(
    "runs %s's %s unasked (fails a handler that looks for the server in the title, which Gemini never writes there)",
    async (server, tool, allowedBy) => {
      const gemini = geminiHandler();
      const answer = await gemini.handler.handle(geminiCall(server, tool));
      expect(pickedOf(answer)).toBe(ACP_ALLOW_OPTION);
      expect(gemini.requestPermission).not.toHaveBeenCalled();
      expect(gemini.decisions).toMatchObject([{ allowedBy }]);
    },
  );

  it("runs a Builder change unasked, after the turn's checkpoint (fails a handler that allows the call without treating it as a change)", async () => {
    const gemini = geminiHandler();
    await gemini.handler.handle(geminiCall("dms", "builder_add_block"));
    expect(gemini.order).toEqual(["checkpoint"]);
    expect(gemini.decisions).toMatchObject([{ allowedBy: "builder_auto" }]);
  });

  it("asks about the same tool name of another server, and about a call that names none (fails a handler that trusts the tool's name whatever its server)", async () => {
    expect(await cardsFor(geminiCall("github", "typecheck"))).toBe(1);
    expect(await cardsFor(geminiCall("github", "ask_question"))).toBe(1);
    expect(
      await cardsFor(request({ kind: "other", title: "typecheck(ref: /a)" })),
    ).toBe(1);
  });

  it.each([
    "builder_delete_page",
    "builder_configure_project",
    "a_tool_added_later",
  ])(
    "asks each time about %s, which the DMS may hold (fails a handler that waits for the DMS's refusal, which Gemini rewords, and lets the repeat that confirms it through)",
    async (tool) => {
      const gemini = geminiHandler();
      expect(await cardsFor(geminiCall("dms", tool), gemini)).toBe(1);
      expect(await cardsFor(geminiCall("dms", tool), gemini)).toBe(2);
    },
  );

  it.each(["Grep", "load_skill", "mcp__dms__typecheck"])(
    "asks about another server's tool, a deletion and a call that names no server, titled %s (fails a handler that reads a tool from the title, which is the call's `command` argument when it has one)",
    async (title) => {
      expect(await cardsFor(geminiCall("github", "run", title))).toBe(1);
      expect(
        await cardsFor(geminiCall("dms", "builder_delete_page", title)),
      ).toBe(1);
      expect(await cardsFor(request({ kind: "other", title }))).toBe(1);
    },
  );

  it("asks about a block removal only while its setting is on, and shows what Gemini says of it (fails a card that names the tool and not the block)", async () => {
    const removal = geminiCall(
      "dms",
      "builder_remove_block",
      "builder_remove_block(pageRef: /about, blockId: hero)",
    );
    expect(await cardsFor(removal, geminiHandler(false))).toBe(0);
    const gemini = geminiHandler();
    expect(await cardsFor(removal, gemini)).toBe(1);
    expect(
      JSON.stringify(gemini.requestPermission.mock.calls[0]?.[0].args),
    ).toContain("blockId: hero");
  });
});
