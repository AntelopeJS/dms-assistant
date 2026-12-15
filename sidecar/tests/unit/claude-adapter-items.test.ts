import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type {
  RunnerActivity,
  RunnerEvent,
  RunnerToolUse,
} from "../../src/agent/runner-events.js";
import type { ToolItem } from "../../src/protocol/tool-items.js";
import { messageToEvents } from "../../src/providers/claude/adapter.js";
import { readClaudeStream } from "../helpers/tool-call-fixtures.js";

const events: RunnerEvent[] = readClaudeStream("tool-calls.json").flatMap(
  (m) => [...messageToEvents(m)],
);

const calls = new Map(
  events.flatMap((event) =>
    event.type === "tool_use" ? [[event.callId, event] as const] : [],
  ),
);

function callOf(callId: string): RunnerToolUse {
  const call = calls.get(callId);
  if (call === undefined) throw new Error(`no recorded call ${callId}`);
  return call;
}

function itemOf(callId: string): ToolItem {
  return callOf(callId).item;
}

function itemsOf(kind: RunnerActivity["kind"]): Array<ToolItem | undefined> {
  return events.flatMap((event) =>
    event.type === "activity" && event.kind === kind ? [event.item] : [],
  );
}

describe("the items of the recorded Claude calls: names and files", () => {
  it("keeps the provider's own name and arguments beside the item (fails an adapter that replaces them with the item's fields)", () => {
    expect(callOf("toolu_003")).toMatchObject({
      toolName: "Edit",
      args: {
        file_path: "src/pages/home.ts",
        old_string: "const a = 1;",
        new_string: "const a = 2;",
      },
    });
    expect(callOf("toolu_050")).toMatchObject({
      toolName: "mcp__dms__builder_catalog",
      args: {},
    });
  });

  it("reads a Read as a file read of its path, and a NotebookRead as a read of its notebook (fails a Read left a generic tool)", () => {
    expect(itemOf("toolu_000")).toEqual({
      type: "file_read",
      path: "src/pages/home.ts",
    });
    expect(itemOf("toolu_020")).toEqual({
      type: "file_read",
      path: "notes/analysis.ipynb",
    });
  });

  it("reads a Write as a whole-file write (fails a Write read as a replacement)", () => {
    expect(itemOf("toolu_002")).toEqual({
      type: "file_change",
      changes: [
        {
          path: "src/pages/new.ts",
          edit: { type: "write", content: "export const a = 1;\n" },
        },
      ],
    });
  });

  it("reads an Edit as one replacement, with its replace-all flag (fails an Edit that drops the flag)", () => {
    expect(itemOf("toolu_003")).toMatchObject({
      changes: [
        {
          edit: {
            type: "replace",
            steps: [
              {
                oldText: "const a = 1;",
                newText: "const a = 2;",
                replaceAll: false,
              },
            ],
          },
        },
      ],
    });
    expect(itemOf("toolu_004")).toMatchObject({
      changes: [
        {
          edit: {
            type: "replace",
            steps: [{ oldText: "x", newText: "y", replaceAll: true }],
          },
        },
      ],
    });
  });

  it("reads a MultiEdit as every one of its steps, in order (fails a MultiEdit that keeps the first step only)", () => {
    expect(itemOf("toolu_005")).toEqual({
      type: "file_change",
      changes: [
        {
          path: "src/pages/home.ts",
          edit: {
            type: "replace",
            steps: [
              { oldText: "a", newText: "b", replaceAll: false },
              { oldText: "c", newText: "d", replaceAll: true },
            ],
          },
        },
      ],
    });
  });

  it("reads a NotebookEdit as a notebook change of its notebook (fails a notebook edit read from file_path)", () => {
    expect(itemOf("toolu_006")).toEqual({
      type: "file_change",
      changes: [{ path: "notes/analysis.ipynb", edit: { type: "notebook" } }],
    });
  });

  it("keeps an Edit with no arguments a change of no path (fails a mapper that drops the call)", () => {
    expect(itemOf("toolu_010")).toEqual({
      type: "file_change",
      changes: [
        {
          path: "",
          edit: {
            type: "replace",
            steps: [{ oldText: "", newText: "", replaceAll: false }],
          },
        },
      ],
    });
  });
});

describe("the items of the recorded Claude calls: commands, searches and the web", () => {
  it("reads a Bash as a command, whatever else it carries (fails a command read from its description)", () => {
    expect(itemOf("toolu_011")).toEqual({
      type: "command",
      command: "pnpm add dayjs",
    });
  });

  it("reads Glob, Grep and LS as the three scopes of a file search (fails a Grep read as a name search)", () => {
    expect(itemOf("toolu_016")).toEqual({
      type: "file_search",
      scope: "names",
      pattern: "*.ts",
      path: "src/pages",
    });
    expect(itemOf("toolu_017")).toEqual({
      type: "file_search",
      scope: "contents",
      pattern: "TODO",
      path: "src",
    });
    expect(itemOf("toolu_019")).toEqual({
      type: "file_search",
      scope: "folder",
      pattern: "",
      path: "src",
    });
  });

  it("reads WebFetch and WebSearch as a fetch of a URL and a search of a query (fails a search read as a fetch)", () => {
    expect(itemOf("toolu_021")).toEqual({
      type: "web_fetch",
      url: "https://example.com/docs/page",
    });
    expect(itemOf("toolu_023")).toEqual({
      type: "web_search",
      query: "antelopejs dms blocks",
    });
  });
});

describe("the items of the recorded Claude calls: the agent's own tools and MCP", () => {
  it("reads a TodoWrite as every one of its todos, with their active form and status, an empty one and a status Claude Code does not name included (fails a todo list that loses a step or its status)", () => {
    expect(itemOf("toolu_024")).toEqual({
      type: "todo",
      todos: [
        { content: "Do A", activeForm: "Doing A", status: "in_progress" },
        { content: "Do B", status: "pending" },
        { content: "", status: "completed" },
        { content: "Do C", activeForm: "Doing C", status: "blocked" },
      ],
    });
  });

  it("reads Task and Agent, Claude Code's old and current name, as one sub-agent (fails an Agent left a generic tool)", () => {
    const task = itemOf("toolu_025");
    expect(task).toEqual({
      type: "subagent",
      description: "Explore the pages",
    });
    expect(itemOf("toolu_026")).toEqual(task);
  });

  it("reads ExitPlanMode as a plan, and EnterPlanMode as a generic tool (fails an EnterPlanMode that draws a plan card)", () => {
    expect(itemOf("toolu_027")).toEqual({
      type: "plan",
      plan: "1. Do A\n2. Do B",
    });
    expect(itemOf("toolu_028")).toEqual({
      type: "tool",
      name: "EnterPlanMode",
      args: {},
    });
  });

  it("reads a Skill by its skill argument, else by its command (fails a skill read from one key only)", () => {
    expect(itemOf("toolu_029")).toEqual({ type: "skill", name: "dms-pages" });
    expect(itemOf("toolu_030")).toEqual({
      type: "skill",
      name: "dms-best-practices",
    });
  });

  it("reads a ToolSearch as a search of its query (fails a ToolSearch left a generic tool)", () => {
    expect(itemOf("toolu_032")).toEqual({
      type: "tool_search",
      query: "page blocks",
    });
  });

  it("keeps a tool no item type describes a generic tool, named as Claude Code named it, with its arguments (fails a mapper that guesses a type by argument names)", () => {
    expect(itemOf("toolu_042")).toEqual({
      type: "tool",
      name: "SomeFutureTool",
      args: { path: "src/a.ts" },
    });
    expect(itemOf("toolu_034")).toEqual({
      type: "tool",
      name: "PowerShell",
      args: { command: "Get-ChildItem" },
    });
  });

  it("reads an MCP tool by its server and its own name, on the chat's server, the DMS's and another's (fails a server read from the wrong segment)", () => {
    expect(itemOf("toolu_043")).toEqual({
      type: "mcp_tool",
      server: "dms-assistant",
      tool: "list_pages",
      args: {},
    });
    expect(itemOf("toolu_051")).toEqual({
      type: "mcp_tool",
      server: "dms",
      tool: "builder_add_block",
      args: {
        pageRef: "Home",
        block: { type: "TopListCard", title: "Top customers" },
      },
    });
    expect(itemOf("toolu_063")).toEqual({
      type: "mcp_tool",
      server: "other-server",
      tool: "do_thing",
      args: { target: "x" },
    });
  });
});

describe("the progress items of the recorded Claude stream", () => {
  it("names the tool being composed, with no arguments yet (fails a progress item that carries a tool name)", () => {
    const writing = itemsOf("writing");
    expect(writing[0]).toEqual({ type: "file_read", path: "" });
    expect(writing).toContainEqual({ type: "command", command: "" });
    expect(writing).toContainEqual({
      type: "mcp_tool",
      server: "dms",
      tool: "builder_add_block",
      args: {},
    });
  });

  it("names the tool that reports it is still running, whichever its kind (fails a running tool read from a bare name)", () => {
    const running = itemsOf("tool");
    expect(running).toHaveLength(64);
    expect(running).toContainEqual({
      type: "file_change",
      changes: [{ path: "", edit: { type: "write", content: "" } }],
    });
    expect(running).toContainEqual({
      type: "tool",
      name: "SomeFutureTool",
      args: {},
    });
  });
});

describe("a tool result that carries an image", () => {
  it("keeps the image block in the result, so the model receives the screenshot of mockup_verify (fails an adapter that flattens the result to its text)", () => {
    const content = [
      { type: "text", text: '{"consoleErrors":[]}' },
      {
        type: "image",
        source: { type: "base64", media_type: "image/png", data: "iVBORw0" },
      },
    ];
    const message = z.custom<SDKMessage>().parse({
      type: "user",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "toolu_v", content }],
      },
    });
    expect([...messageToEvents(message)]).toEqual([
      {
        type: "tool_result",
        callId: "toolu_v",
        result: content,
        isError: false,
      },
    ]);
  });
});
