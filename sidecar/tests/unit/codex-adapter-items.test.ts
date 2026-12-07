import { describe, expect, it } from "vitest";
import type {
  RunnerEvent,
  RunnerToolUse,
} from "../../src/agent/runner-events.js";
import type { JsonValue } from "../../src/protocol/json.js";
import type { ToolItem } from "../../src/protocol/tool-items.js";
import { createCodexAdapter } from "../../src/providers/codex/adapter.js";
import { readNotifications } from "../helpers/codex-dumps.js";

function replay(name: string): RunnerToolUse[] {
  const adapter = createCodexAdapter();
  return readNotifications(name)
    .flatMap((notification) => adapter.handle(notification))
    .filter((event): event is RunnerToolUse => event.type === "tool_use");
}

function callOf(dump: string, callId: string): RunnerToolUse {
  const call = replay(dump).find((use) => use.callId === callId);
  if (call === undefined) throw new Error(`no call ${callId} in ${dump}`);
  return call;
}

function started(item: { [key: string]: JsonValue }): RunnerEvent[] {
  return createCodexAdapter().handle({
    method: "item/started",
    params: { item: { status: "inProgress", ...item } },
  });
}

function onlyCall(events: RunnerEvent[]): RunnerToolUse {
  const [call] = events;
  if (call?.type !== "tool_use") throw new Error("expected a tool call");
  return call;
}

function itemsOf(events: RunnerEvent[]): ToolItem[] {
  return events.flatMap((event) =>
    event.type === "tool_use" ? [event.item] : [],
  );
}

describe("the items of the recorded Codex calls", () => {
  it("reports a command under Codex's own name, as a command (fails a command renamed to a Claude Bash)", () => {
    const call = callOf(
      "q1b-readonly-command-no-write.jsonl",
      "call_7N1LuwvUWugmJ9UZUdFU9EfI",
    );
    const command =
      "/usr/bin/zsh -lc \"cd <HOST_PROJECT_ROOT> && ls -la && echo '--- readme.txt ---' && sed -n '1,200p' readme.txt\"";
    expect(call).toMatchObject({
      toolName: "commandExecution",
      args: { command },
    });
    expect(call.item).toEqual({ type: "command", command });
  });

  it("reports a file change under Codex's own name, as a patch of its kind (fails a change read as a whole-file write)", () => {
    const call = callOf(
      "q1-readonly-write-escalation.jsonl",
      "call_3hK5SUlNPmOoDumvK2KaarTx:0",
    );
    expect(call).toMatchObject({
      toolName: "fileChange",
      args: { path: "<HOST_PROJECT_ROOT>/hello.txt", kind: "add" },
    });
    expect(call.item).toEqual({
      type: "file_change",
      changes: [
        {
          path: "<HOST_PROJECT_ROOT>/hello.txt",
          edit: { type: "patch", kind: "add", diff: "" },
        },
      ],
    });
  });

  it("reads an update as an update patch (fails a patch kind that is always add)", () => {
    const call = callOf(
      "recette-2-file-edit.jsonl",
      "call_JKR5EEVvXxp3Sz2sf0PmKdSc:0",
    );
    expect(call.item).toMatchObject({
      changes: [{ edit: { type: "patch", kind: "update" } }],
    });
  });

  it("reports an MCP call under the name every provider gives it, as an MCP tool of its server (fails an MCP call read as a generic tool)", () => {
    const call = callOf("synthetic-mcp-tool-call.jsonl", "call_mcp_add");
    expect(call.toolName).toBe("mcp__dms__builder_add_block");
    expect(call.item).toEqual({
      type: "mcp_tool",
      server: "dms",
      tool: "builder_add_block",
      args: {
        pageRef: "Home",
        block: { type: "TopListCard", title: "Top customers" },
      },
    });
    expect(
      callOf("synthetic-mcp-tool-call.jsonl", "call_mcp_list").item,
    ).toEqual({
      type: "mcp_tool",
      server: "dms-assistant",
      tool: "list_pages",
      args: {},
    });
  });
});

describe("the items of Codex calls the dumps do not hold", () => {
  it("reports every change of a patch as a call of its own, with the id of the item and the index of the change (fails a patch reported as one call about its first file)", () => {
    const events = started({
      type: "fileChange",
      id: "patch-1",
      changes: [
        {
          path: "/p/a.ts",
          kind: { type: "update", move_path: "/p/b.ts" },
          diff: "@@",
        },
        { path: "/p/c.ts", kind: { type: "delete" }, diff: "" },
      ],
    });
    expect(events).toMatchObject([
      {
        callId: "patch-1:0",
        toolName: "fileChange",
        args: { path: "/p/a.ts", kind: "update", move_path: "/p/b.ts" },
      },
      {
        callId: "patch-1:1",
        toolName: "fileChange",
        args: { path: "/p/c.ts", kind: "delete" },
      },
    ]);
    expect(itemsOf(events)).toEqual([
      {
        type: "file_change",
        changes: [
          {
            path: "/p/a.ts",
            movePath: "/p/b.ts",
            edit: { type: "patch", kind: "update", diff: "" },
          },
        ],
      },
      {
        type: "file_change",
        changes: [
          {
            path: "/p/c.ts",
            edit: { type: "patch", kind: "delete", diff: "" },
          },
        ],
      },
    ]);
  });

  it("reads a plan update as the steps of the agent, in the statuses of the todo list (fails a plan whose in-progress step stays Codex's inProgress)", () => {
    const adapter = createCodexAdapter();
    const [use] = adapter.handle({
      method: "turn/plan/updated",
      params: {
        plan: [
          { step: "first", status: "inProgress" },
          { step: "second", status: "pending" },
          { step: "third", status: "completed" },
        ],
      },
    });
    expect(use).toMatchObject({
      type: "tool_use",
      toolName: "turnPlan",
      callId: "turnPlan:0",
      args: {
        plan: [
          { step: "first", status: "inProgress" },
          { step: "second", status: "pending" },
          { step: "third", status: "completed" },
        ],
      },
    });
    expect(
      itemsOf(
        adapter.handle({ method: "turn/plan/updated", params: { plan: [] } }),
      ),
    ).toEqual([{ type: "todo", todos: [] }]);
    expect(use).toMatchObject({
      item: {
        type: "todo",
        todos: [
          { content: "first", activeForm: "first", status: "in_progress" },
          { content: "second", activeForm: "second", status: "pending" },
          { content: "third", activeForm: "third", status: "completed" },
        ],
      },
    });
  });

  it("reads a third-party MCP call as an MCP tool of that server, and a call with no arguments as one with none (fails a server read from the tool's name)", () => {
    const call = onlyCall(
      started({
        type: "mcpToolCall",
        id: "mcp-1",
        server: "other",
        tool: "do_thing",
      }),
    );
    expect(call.toolName).toBe("mcp__other__do_thing");
    expect(call.item).toEqual({
      type: "mcp_tool",
      server: "other",
      tool: "do_thing",
      args: {},
    });
  });
});
