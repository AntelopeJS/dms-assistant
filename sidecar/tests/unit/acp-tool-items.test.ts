import { describe, expect, it } from "vitest";
import type { ToolItem } from "../../src/protocol/tool-items.js";
import {
  describeCall,
  openCall,
} from "../../src/providers/acp/call-description.js";
import {
  TOOL_CALL_KINDS,
  type ToolCallFields,
} from "../../src/providers/acp/schemas.js";
import { toolItemOf } from "../../src/providers/tool-items.js";

/** What the chat shows of a call the agent sent as `fields`, read back the way a stored call is. */
function itemOf(fields: Partial<ToolCallFields>): ToolItem {
  const { toolName, args } = describeCall(
    openCall({ toolCallId: "c1", ...fields }, true),
  );
  return toolItemOf(toolName, args);
}

describe("ACP call to tool item", () => {
  it("reads a command from its input, and from the title when the agent sent no input (fails a mapping that reports an empty command when the input is missing)", () => {
    expect(
      itemOf({
        kind: "execute",
        title: "bash",
        rawInput: { command: "pnpm test", cwd: "/p" },
      }),
    ).toEqual({ type: "command", command: "pnpm test" });
    expect(itemOf({ kind: "execute", title: "ls -la" })).toEqual({
      type: "command",
      command: "ls -la",
    });
    expect(
      itemOf({ kind: "execute", rawInput: { command: ["git", "status"] } }),
    ).toEqual({ type: "command", command: "git status" });
  });

  it("reads a new file from the diff the agent reported (fails a mapping that calls every edit a patch)", () => {
    expect(
      itemOf({
        kind: "edit",
        content: [
          { type: "diff", path: "/p/a.md", oldText: null, newText: "hello" },
        ],
      }),
    ).toEqual({
      type: "file_change",
      changes: [{ path: "/p/a.md", edit: { type: "write", content: "hello" } }],
    });
  });

  it("reads an edit of a file as the replacement the diff says (fails a mapping that turns a replacement into a write of the new text)", () => {
    expect(
      itemOf({
        kind: "edit",
        content: [
          { type: "diff", path: "/p/a.md", oldText: "old", newText: "new" },
        ],
      }),
    ).toEqual({
      type: "file_change",
      changes: [
        {
          path: "/p/a.md",
          edit: {
            type: "replace",
            steps: [{ oldText: "old", newText: "new", replaceAll: false }],
          },
        },
      ],
    });
  });

  it("reads a write the agent describes only in its input, as OpenCode does (fails a mapping that reads only the diffs an agent reports)", () => {
    expect(
      itemOf({
        kind: "edit",
        title: "write",
        locations: [{ path: "/p/notes/n.md" }],
        rawInput: { filePath: "/p/notes/n.md", content: "text" },
      }),
    ).toEqual({
      type: "file_change",
      changes: [
        { path: "/p/notes/n.md", edit: { type: "write", content: "text" } },
      ],
    });
  });

  it("keeps the file a call names when the agent says nothing of what it writes, so a permission still sees the path (fails a mapping that drops a change with no content, which no permission could then see)", () => {
    expect(itemOf({ kind: "edit", locations: [{ path: "/p/x.ts" }] })).toEqual({
      type: "file_change",
      changes: [
        {
          path: "/p/x.ts",
          edit: { type: "patch", kind: "update", diff: "" },
        },
      ],
    });
  });

  it("reads a deletion as a deletion, not as a write of nothing (fails a mapping that reads a deletion as a write)", () => {
    expect(
      itemOf({ kind: "delete", locations: [{ path: "/p/old.ts" }] }),
    ).toEqual({
      type: "file_change",
      changes: [
        {
          path: "/p/old.ts",
          edit: { type: "patch", kind: "delete", diff: "" },
        },
      ],
    });
  });

  it("reads a read, a search and a fetch (fails a mapping that leaves them generic tools, which every mode would ask about)", () => {
    expect(itemOf({ kind: "read", locations: [{ path: "/p/a.ts" }] })).toEqual({
      type: "file_read",
      path: "/p/a.ts",
    });
    expect(
      itemOf({
        kind: "search",
        title: "grep",
        rawInput: { pattern: "TODO", path: "/p/src" },
      }),
    ).toEqual({
      type: "file_search",
      scope: "contents",
      pattern: "TODO",
      path: "/p/src",
    });
    expect(
      itemOf({ kind: "fetch", rawInput: { url: "https://example.com" } }),
    ).toEqual({ type: "web_fetch", url: "https://example.com" });
  });
});

describe("ACP call to an MCP tool", () => {
  it.each([
    ["dms_builder_catalog", "dms", "builder_catalog"],
    ["dms-assistant_ask_user", "dms-assistant", "ask_user"],
    ["mcp_dms_builder_add_block", "dms", "builder_add_block"],
  ])(
    "reads the title %s as the tool of a first-party server when the agent files the call under no kind or `other` (fails a mapping that does not recognise the agent's real MCP title)",
    (title, server, tool) => {
      expect(itemOf({ kind: "other", title, rawInput: { a: 1 } })).toEqual({
        type: "mcp_tool",
        server,
        tool,
        args: { a: 1 },
      });
      expect(itemOf({ title, rawInput: { a: 1 } })).toEqual({
        type: "mcp_tool",
        server,
        tool,
        args: { a: 1 },
      });
    },
  );

  it("maps the title OpenCode gives an MCP call, `dms_echo_note` of kind `other`, to `mcp__dms__echo_note` (fails a mapping that stops reading the real title)", () => {
    expect(
      describeCall(
        openCall(
          {
            toolCallId: "c1",
            kind: "other",
            title: "dms_echo_note",
            rawInput: { text: "hello" },
          },
          true,
        ),
      ),
    ).toEqual({ toolName: "mcp__dms__echo_note", args: { text: "hello" } });
  });

  it.each(TOOL_CALL_KINDS.filter((kind) => kind !== "other"))(
    "never reads a call of kind %s as a tool of a first-party server, whatever its title says (fails a mapping that routes by title before kind)",
    (kind) => {
      expect(itemOf({ kind, title: "dms_builder_catalog" }).type).not.toBe(
        "mcp_tool",
      );
    },
  );

  it.each([
    "dms_x=1; rm -rf ~",
    "dms_builder_catalog extra",
    "dms_a/b",
    "dms_$(id)",
  ])(
    "keeps the title %s as a tool of its own, since what follows the prefix is not a plain tool name (fails a mapping that takes any suffix as the tool)",
    (title) => {
      expect(itemOf({ kind: "other", title })).toMatchObject({
        type: "tool",
        name: title,
      });
    },
  );

  it("keeps the title of a tool no first-party server serves, as a tool of its own (fails a mapping that calls any underscore title an MCP tool of the DMS)", () => {
    expect(
      itemOf({
        kind: "other",
        title: "github_create_issue",
        rawInput: { title: "x" },
      }),
    ).toEqual({
      type: "tool",
      name: "github_create_issue",
      args: { title: "x" },
    });
  });

  it("does not read a tool that merely starts like a server's name as that server's (fails a prefix match without the separator)", () => {
    expect(itemOf({ kind: "other", title: "dmsx_tool" })).toMatchObject({
      type: "tool",
    });
  });

  it("names a call of a kind no item describes by its title, or by its kind when it has none (fails a mapping that leaves such a call unnamed)", () => {
    expect(itemOf({ kind: "think", title: "Planning" })).toMatchObject({
      type: "tool",
      name: "Planning",
    });
    expect(itemOf({ kind: "switch_mode" })).toMatchObject({
      type: "tool",
      name: "switch_mode",
    });
  });
});

describe("GitHub Copilot CLI edits", () => {
  it("reads the file and the unified diff GitHub Copilot CLI asks with (fails a card that shows an empty change)", () => {
    const diff = "--- a/p/a.txt\n+++ b/p/a.txt\n@@ -1 +1 @@\n-one\n+two\n";
    expect(
      itemOf({
        kind: "edit",
        title: "Update file",
        rawInput: { fileName: "/p/a.txt", diff },
      }),
    ).toEqual({
      type: "file_change",
      changes: [
        { path: "/p/a.txt", edit: { type: "patch", kind: "update", diff } },
      ],
    });
  });
});
