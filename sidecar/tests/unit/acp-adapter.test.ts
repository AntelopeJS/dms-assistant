import { describe, expect, it } from "vitest";
import type { RunnerEvent } from "../../src/agent/runner-events.js";
import { createAcpAdapter } from "../../src/providers/acp/adapter.js";
import type {
  SessionUpdate,
  ToolCallFields,
} from "../../src/providers/acp/schemas.js";
import { toolItemOf } from "../../src/providers/tool-items.js";
import { RECORDED_ROOT, recordedTurns } from "../helpers/acp-fixtures.js";

const NOTE = `${RECORDED_ROOT}/notes/acp-note.md`;

const TURNS = recordedTurns("opencode");
const MCP_TURN = TURNS.find((turn) => turn.match === "echo_note");
const WRITE_TURN = TURNS.find((turn) => turn.match === "");

function runTurn(updates: readonly SessionUpdate[]): RunnerEvent[] {
  const adapter = createAcpAdapter();
  return [
    ...updates.flatMap((update) => adapter.handleUpdate(update)),
    ...adapter.finishTurn(),
  ];
}

/** One line per event, a run of the same activity folded into one, so a long recording reads as its shape. */
function linesOf(events: readonly RunnerEvent[]): string[] {
  const lines: string[] = [];
  let run = 0;
  const flush = (): void => {
    if (run > 0) lines.push(`thinking x${run}`);
    run = 0;
  };
  for (const event of events) {
    if (event.type === "activity" && event.kind === "thinking") {
      run += 1;
      continue;
    }
    flush();
    switch (event.type) {
      case "activity":
        lines.push(`activity ${event.kind} ${event.item?.type ?? "-"}`);
        break;
      case "tool_use":
        lines.push(`tool_use ${event.callId} ${event.item.type}`);
        break;
      case "tool_result":
        lines.push(
          `tool_result ${event.callId} ${event.isError ? "failed" : "ok"}`,
        );
        break;
      case "assistant_text_delta":
        lines.push(`text ${event.text}`);
        break;
      case "assistant_text":
        lines.push(`stored ${event.text}`);
        break;
      default:
        lines.push(event.type);
    }
  }
  flush();
  return lines;
}

function call(fields: Partial<ToolCallFields>): SessionUpdate {
  return { kind: "tool", call: { toolCallId: "c1", ...fields } };
}

function callUpdate(fields: Partial<ToolCallFields>): SessionUpdate {
  return { kind: "tool", call: { toolCallId: "c1", ...fields } };
}

describe("ACP adapter storing the agent's text", () => {
  it("ends the text a call interrupts before that call, and starts another after it (fails an adapter that stores the whole answer after the calls)", () => {
    const text = (part: string): SessionUpdate => ({
      kind: "message",
      text: part,
    });
    expect(
      linesOf(
        runTurn([
          text("I look"),
          text(" first."),
          call({
            kind: "read",
            status: "completed",
            rawInput: { filePath: "a.ts" },
          }),
          text("Done."),
        ]),
      ).filter((line) => !line.startsWith("text ")),
    ).toEqual([
      "stored I look first.",
      "tool_use c1 file_read",
      "tool_result c1 ok",
      "stored Done.",
    ]);
  });
});

describe("ACP adapter on the real OpenCode recording", () => {
  it("turns the file-writing turn into this exact sequence of events (fails an adapter that drops, reorders or doubles an event of the recording)", () => {
    expect(linesOf(runTurn(WRITE_TURN?.updates ?? []))).toEqual([
      "thinking x9",
      "activity tool command",
      "tool_use call_1429db3eaccf41019721a594 command",
      "tool_result call_1429db3eaccf41019721a594 ok",
      "thinking x18",
      "activity tool command",
      "tool_use call_8abf8fc511f34629badc710b command",
      "tool_result call_8abf8fc511f34629badc710b ok",
      "activity tool file_change",
      "tool_use call_9072218c3ec347abb70facac file_change",
      "tool_result call_9072218c3ec347abb70facac ok",
      "thinking x8",
      "activity tool command",
      "tool_use call_5f34ed9d2de9439796c70bf4 command",
      "tool_result call_5f34ed9d2de9439796c70bf4 ok",
      "activity tool command",
      "tool_use call_f1f64078b465403ba7bc994e command",
      "tool_result call_f1f64078b465403ba7bc994e ok",
      "text Created `notes/acp-n",
      'text ote.md` with exactly "',
      'text Written over ACP."',
      'stored Created `notes/acp-note.md` with exactly "Written over ACP."',
    ]);
  });

  it("reports the write as one file change with the content the agent sent, once its arguments are known (fails an adapter that announces the call while its arguments are still empty)", () => {
    const uses = runTurn(WRITE_TURN?.updates ?? []).filter(
      (event) => event.type === "tool_use" && event.item.type === "file_change",
    );
    expect(uses.map((use) => use.type === "tool_use" && use.item)).toEqual([
      {
        type: "file_change",
        changes: [
          { path: NOTE, edit: { type: "write", content: "Written over ACP." } },
        ],
      },
    ]);
  });

  it("announces a call once, however many in-progress updates the agent repeats (fails an adapter that announces on every update)", () => {
    const events = runTurn(WRITE_TURN?.updates ?? []);
    const lsCall = "call_1429db3eaccf41019721a594";
    expect(
      events.filter(
        (event) => event.type === "tool_use" && event.callId === lsCall,
      ),
    ).toHaveLength(1);
  });

  it("names a call to the DMS MCP server by its title and keeps the arguments the agent sent (fails an adapter that reports the call as a tool named by its title)", () => {
    const uses = runTurn(MCP_TURN?.updates ?? []).flatMap((event) =>
      event.type === "tool_use" ? [event] : [],
    );
    expect(uses).toHaveLength(1);
    expect(uses[0]).toMatchObject({
      toolName: "mcp__dms__echo_note",
      args: { text: "hello" },
      item: {
        type: "mcp_tool",
        server: "dms",
        tool: "echo_note",
        args: { text: "hello" },
      },
    });
  });

  it("reads back every call it reported to the item it reported (fails an adapter whose names the transcript cannot read back)", () => {
    for (const turn of [MCP_TURN, WRITE_TURN]) {
      for (const event of runTurn(turn?.updates ?? [])) {
        if (event.type !== "tool_use") continue;
        expect(toolItemOf(event.toolName, event.args)).toEqual(event.item);
      }
    }
  });
});

describe("ACP adapter call states", () => {
  it("shows a call as it is composed and announces it when it starts running (fails an adapter that announces a call while it is only pending)", () => {
    expect(
      linesOf(
        runTurn([
          call({ title: "bash", kind: "execute", status: "pending" }),
          callUpdate({
            status: "in_progress",
            rawInput: { command: "ls" },
          }),
          callUpdate({ status: "completed" }),
        ]),
      ),
    ).toEqual([
      "activity tool command",
      "tool_use c1 command",
      "tool_result c1 ok",
    ]);
  });

  it("announces and ends a call that arrives already completed (fails an adapter that waits for an in-progress update)", () => {
    expect(
      linesOf(
        runTurn([
          call({
            title: "cat a.txt",
            kind: "read",
            status: "completed",
            locations: [{ path: "/p/a.txt" }],
          }),
        ]),
      ),
    ).toEqual(["tool_use c1 file_read", "tool_result c1 ok"]);
  });

  it("ends a failed call as an error (fails an adapter that ends a failed call as a success)", () => {
    expect(
      linesOf(
        runTurn([
          call({ kind: "execute", status: "in_progress", title: "false" }),
          callUpdate({ status: "failed" }),
        ]),
      ),
    ).toEqual(["tool_use c1 command", "tool_result c1 failed"]);
  });

  it("ignores what an ended call is sent afterwards (fails an adapter that announces or ends a call twice)", () => {
    expect(
      linesOf(
        runTurn([
          call({ kind: "execute", status: "completed", title: "true" }),
          callUpdate({ status: "in_progress" }),
          callUpdate({ status: "completed" }),
        ]),
      ),
    ).toEqual(["tool_use c1 command", "tool_result c1 ok"]);
  });

  it("opens a call from an update that comes before its announcement (fails an adapter that drops updates of a call it never saw announced)", () => {
    expect(
      linesOf(
        runTurn([
          callUpdate({ kind: "execute", status: "in_progress", title: "ls" }),
          callUpdate({ status: "completed" }),
        ]),
      ),
    ).toEqual(["tool_use c1 command", "tool_result c1 ok"]);
  });

  it("ends a call the turn left running as stopped, and drops one that never started (fails an adapter that leaves the turn's tool counter open)", () => {
    const events = runTurn([
      call({ kind: "execute", status: "in_progress", title: "sleep 9" }),
      call({
        toolCallId: "c2",
        kind: "execute",
        status: "pending",
        title: "ls",
      }),
    ]);
    expect(linesOf(events)).toEqual([
      "tool_use c1 command",
      "activity tool command",
      "tool_result c1 failed",
    ]);
    expect(events.at(-1)).toMatchObject({
      type: "tool_result",
      isStopped: true,
    });
  });
});

describe("ACP adapter calls named by a permission request", () => {
  it("announces a call a permission request names, once, and not again when it starts (fails an adapter that asks about a call the chat has not shown, or shows it twice)", () => {
    const adapter = createAcpAdapter();
    const named = adapter.nameCall({
      toolCallId: "c1",
      kind: "edit",
      title: "Edit a.txt",
      status: "pending",
      rawInput: { path: "/p/a.txt", content: "x" },
    });
    expect(linesOf(named.events)).toEqual(["tool_use c1 file_change"]);
    expect(named.call).toMatchObject({
      callId: "c1",
      toolName: "acp_file_change",
    });
    const afterwards = adapter.handleUpdate(
      callUpdate({ status: "in_progress" }),
    );
    expect(afterwards).toEqual([]);
  });

  it("names a call it already announced without announcing it twice (fails an adapter that announces again when a permission names the call)", () => {
    const adapter = createAcpAdapter();
    adapter.handleUpdate(
      call({ kind: "execute", status: "in_progress", title: "ls" }),
    );
    const named = adapter.nameCall({ toolCallId: "c1" });
    expect(named.events).toEqual([]);
    expect(named.call.toolName).toBe("acp_command");
  });

  it("describes a named call by what the agent has said of it so far, and announces it to the chat as it was first described (fails an adapter that freezes the description of the announcement for the permission, or rewrites the announcement)", () => {
    const adapter = createAcpAdapter();
    const announced = adapter.handleUpdate(
      call({ kind: "edit", status: "in_progress", title: "Edit" }),
    );
    expect(announced).toMatchObject([
      {
        type: "tool_use",
        item: { type: "file_change", changes: [] },
      },
    ]);
    const named = adapter.nameCall({
      toolCallId: "c1",
      rawInput: { path: "/p/.env", content: "x" },
    });
    expect(named.events).toEqual([]);
    expect(named.call).toEqual({
      callId: "c1",
      readTargets: [],
      toolName: "acp_file_change",
      args: {
        changes: [{ path: "/p/.env", kind: "edit", newText: "x" }],
      },
    });
  });

  it("asks for the project prompt again after a compaction, once (fails an adapter that forgets a compaction, or reports it on every turn after)", () => {
    const adapter = createAcpAdapter();
    adapter.handleUpdate({ kind: "compaction", status: "in_progress" });
    expect(adapter.takeCompaction()).toBe(false);
    adapter.handleUpdate({ kind: "compaction", status: "completed" });
    expect(adapter.takeCompaction()).toBe(true);
    expect(adapter.takeCompaction()).toBe(false);
  });
});
