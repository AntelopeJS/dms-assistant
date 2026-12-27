import { describe, expect, it } from "vitest";
import type {
  RunnerEvent,
  RunnerToolResult,
  RunnerToolUse,
} from "../../src/agent/runner-events.js";
import { MCP_TOOL_NAME_PREFIX } from "../../src/constants/mcp.js";
import { createCodexAdapter } from "../../src/providers/codex/adapter.js";
import { CODEX_TOOL_NAMES } from "../../src/providers/codex/tool-items.js";
import { readNotifications } from "../helpers/codex-dumps.js";

function replay(name: string): RunnerEvent[] {
  const adapter = createCodexAdapter();
  return readNotifications(name).flatMap((n) => adapter.handle(n));
}

function toolUses(events: RunnerEvent[]): RunnerToolUse[] {
  return events.filter((e): e is RunnerToolUse => e.type === "tool_use");
}

function toolResults(events: RunnerEvent[]): RunnerToolResult[] {
  return events.filter((e): e is RunnerToolResult => e.type === "tool_result");
}

function unpairedCallIds(events: RunnerEvent[]): string[] {
  const open = new Set<string>();
  for (const event of events) {
    if (event.type === "tool_use") open.add(event.callId);
    if (event.type === "tool_result") open.delete(event.callId);
  }
  return [...open];
}

const TURN_DUMPS = [
  "recette-1-simple-message.jsonl",
  "recette-2-file-edit.jsonl",
  "recette-3-command-denied.jsonl",
  "recette-4-accept-for-session.jsonl",
  "recette-5-safe-mode.jsonl",
  "recette-plan-todo.jsonl",
  "q1-readonly-write-escalation.jsonl",
  "q1b-readonly-command-no-write.jsonl",
  "q2-interrupt-mid-tool.jsonl",
];

describe("pairing across every recorded turn", () => {
  it.each(TURN_DUMPS)("leaves no tool_use unpaired in %s", (name) => {
    expect(unpairedCallIds(replay(name))).toEqual([]);
  });
});

describe("the calls Codex reports under its own names", () => {
  it("reports a file change as a fileChange carrying the path and kind of the change (fails an adapter that renames it to a Claude Edit)", () => {
    const changes = toolUses(replay("recette-2-file-edit.jsonl")).filter(
      (e) => e.toolName === CODEX_TOOL_NAMES.FILE_CHANGE,
    );
    expect(changes.length).toBeGreaterThan(0);
    expect(changes[0]?.args).toHaveProperty("path", expect.any(String));
    expect(changes[0]?.args).toHaveProperty("kind", expect.any(String));
    expect(changes[0]?.args).not.toHaveProperty("file_path");
  });

  it("reports a command execution as a commandExecution carrying the command (fails an adapter that renames it to a Claude Bash)", () => {
    const commands = toolUses(
      replay("q1b-readonly-command-no-write.jsonl"),
    ).filter((e) => e.toolName === CODEX_TOOL_NAMES.COMMAND);
    expect(commands.length).toBeGreaterThan(0);
    expect(commands[0]?.args).toHaveProperty("command", expect.any(String));
  });

  it("emits no tool_use for userMessage, reasoning or agentMessage", () => {
    const names = new Set(
      toolUses(replay("recette-1-simple-message.jsonl")).map((e) => e.toolName),
    );
    expect(names).toEqual(new Set());
  });

  it("streams assistant deltas and a final assistant text", () => {
    const events = replay("recette-1-simple-message.jsonl");
    expect(events.some((e) => e.type === "assistant_text_delta")).toBe(true);
    expect(events.some((e) => e.type === "assistant_text")).toBe(true);
  });

  it("marks a declined file change as an errored result", () => {
    const results = toolResults(replay("q1-readonly-write-escalation.jsonl"));
    expect(results.some((e) => e.isError)).toBe(true);
  });
});

describe("turn completion", () => {
  it("ends a nominal turn with done, never error", () => {
    const events = replay("recette-1-simple-message.jsonl");
    expect(events.at(-1)).toEqual({ type: "done" });
    expect(events.some((e) => e.type === "error")).toBe(false);
  });

  it("ends an interrupted turn with done and closes the orphan item", () => {
    const events = replay("q2-interrupt-mid-tool.jsonl");
    expect(events.at(-1)).toEqual({ type: "done" });
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(unpairedCallIds(events)).toEqual([]);
    expect(events.some((e) => e.type === "tool_use")).toBe(true);
  });

  it("produces no plan call, because that dump holds no plan events", () => {
    const events = replay("recette-plan-todo.jsonl");
    const plans = events.filter(
      (e) => e.type === "tool_use" && e.toolName === CODEX_TOOL_NAMES.PLAN,
    );
    expect(plans).toEqual([]);
  });
});

describe("what a turn's own thread reports, and a sub-agent's", () => {
  const command = {
    type: "commandExecution",
    id: "cmd-1",
    command: "ls",
    status: "completed",
  };
  const textItem = (type: string, text: string) => ({
    method: "item/completed",
    params: { item: { type, id: `${type}-1`, text } },
  });
  const turnCompleted = {
    method: "turn/completed",
    params: { turn: { status: "completed" } },
  };

  it("ends a Plan only turn with its plan, as the item of the plan card (fails an adapter that drops the plan, shows it as text, or shows it before the message that introduces it)", () => {
    const adapter = createCodexAdapter();
    const events = [
      textItem("plan", "# The plan"),
      textItem("agentMessage", "Here is my proposal."),
      turnCompleted,
      turnCompleted,
    ].flatMap((notification) => adapter.handle(notification));
    expect(events).toEqual([
      { type: "assistant_text", text: "Here is my proposal." },
      expect.objectContaining({
        type: "tool_use",
        item: { type: "plan", plan: "# The plan" },
      }),
      expect.objectContaining({ type: "tool_result", isError: false }),
      { type: "done" },
      { type: "done" },
    ]);
  });

  it("keeps a sub-agent's calls and drops its text and the end of its turn (fails a turn that ends with its first sub-agent)", () => {
    const adapter = createCodexAdapter();
    const events = [
      { method: "item/started", params: { item: command } },
      { method: "item/completed", params: { item: command } },
      textItem("agentMessage", "Sub-agent report"),
      textItem("plan", "Sub-agent plan"),
      turnCompleted,
    ].flatMap((notification) => adapter.handle(notification, true));
    expect(events.map((event) => event.type)).toEqual([
      "tool_use",
      "tool_result",
    ]);
    expect(adapter.handle(turnCompleted)).toEqual([{ type: "done" }]);
  });
});

describe("synthesized events", () => {
  const adapter = createCodexAdapter();

  it("pairs a plan update with its result back to back", () => {
    const events = adapter.handle({
      method: "turn/plan/updated",
      params: {
        plan: [
          { step: "first", status: "inProgress" },
          { step: "second", status: "pending" },
        ],
      },
    });
    expect(events).toHaveLength(2);
    expect(events[0]?.type).toBe("tool_use");
    expect(events[1]?.type).toBe("tool_result");
    expect(events[0]).toMatchObject({
      toolName: CODEX_TOOL_NAMES.PLAN,
      args: {
        plan: [
          { step: "first", status: "inProgress" },
          { step: "second", status: "pending" },
        ],
      },
    });
  });

  it("qualifies an MCP tool call the way the Claude path names it", () => {
    const fresh = createCodexAdapter();
    const events = fresh.handle({
      method: "item/started",
      params: {
        item: {
          type: "mcpToolCall",
          id: "call_1",
          server: "dms-assistant",
          tool: "builder_catalog",
          status: "inProgress",
          arguments: {},
          result: null,
          error: null,
        },
      },
    });
    expect(events[0]).toMatchObject({
      toolName: `${MCP_TOOL_NAME_PREFIX}builder_catalog`,
    });
  });

  it("names another server's tool by that server, not as a dms-assistant tool", () => {
    const events = createCodexAdapter().handle({
      method: "item/started",
      params: {
        item: {
          type: "mcpToolCall",
          id: "call_2",
          server: "other",
          tool: "builder_delete_page",
          status: "inProgress",
          arguments: {},
        },
      },
    });
    expect(events[0]).toMatchObject({
      toolName: "mcp__other__builder_delete_page",
    });
  });

  it("reports a failed turn with the error message, not the error code", () => {
    const fresh = createCodexAdapter();
    const events = fresh.handle({
      method: "turn/completed",
      params: {
        turn: {
          status: "failed",
          error: { message: "stream disconnected", codexErrorInfo: "other" },
        },
      },
    });
    expect(events).toEqual([
      { type: "error", message: "stream disconnected" },
      { type: "done" },
    ]);
  });
});

describe("activity with nothing to show yet", () => {
  it("reports reasoning and command output as activity, not as tools", () => {
    const fresh = createCodexAdapter();
    const reasoning = fresh.handle({
      method: "item/reasoning/summaryTextDelta",
      params: { itemId: "item-r", delta: "Reading the mockup" },
    });
    const output = fresh.handle({
      method: "item/commandExecution/outputDelta",
      params: { itemId: "item-c", delta: "installing" },
    });
    expect(reasoning).toEqual([{ type: "activity", kind: "thinking" }]);
    expect(output).toEqual([{ type: "activity", kind: "tool" }]);
  });

  it("reads a reconnecting error as a retry, never as the end of the turn", () => {
    const fresh = createCodexAdapter();
    const events = fresh.handle({
      method: "error",
      params: { message: "stream disconnected before completion" },
    });
    expect(events).toEqual([{ type: "activity", kind: "retrying" }]);
  });

  it("finds reasoning activity in a recorded turn", () => {
    const kinds = replay("recette-1-simple-message.jsonl")
      .filter((event) => event.type === "activity")
      .map((event) => (event.type === "activity" ? event.kind : null));
    expect(kinds).toContain("thinking");
  });
});
