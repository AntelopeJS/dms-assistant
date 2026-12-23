import { describe, expect, it, vi } from "vitest";
import type { PendingRequest } from "../../src/agent/permission-bus.js";
import {
  type ActivityRecord,
  buildActivityRecords,
  toActivityRow,
} from "../../src/audit/activity.js";
import { diffFromArgs, queryActivity } from "../../src/audit/activity-query.js";
import { activityTarget } from "../../src/audit/activity-target.js";
import type { JsonValue } from "../../src/protocol/json.js";
import type { ConversationEntry } from "../../src/state/conversations.js";
import type { ChangeSetRecord, StoredMessage } from "../../src/state/types.js";

const NOW = Date.UTC(2026, 9, 7, 12);
const ROOT = "/srv/app";

function call(
  callId: string,
  toolName: string,
  args: JsonValue,
  allowedBy: StoredMessage["allowedBy"] = "approved",
): StoredMessage[] {
  return [
    {
      role: "tool_use",
      content: JSON.stringify(args),
      toolName,
      callId,
      timestampMs: NOW,
    },
    {
      role: "tool_result",
      content: '"ok"',
      callId,
      outcome: "done",
      allowedBy,
      timestampMs: NOW + 50,
    },
  ];
}

function recordsOf(
  messages: StoredMessage[],
  options: {
    changeSets?: ChangeSetRecord[];
    pending?: PendingRequest[];
  } = {},
): ActivityRecord[] {
  const entry: ConversationEntry = {
    id: "c1",
    title: "Build a page",
    conversation: {
      createdAtMs: NOW,
      updatedAtMs: NOW,
      provider: "codex",
      messages,
    },
  };
  return buildActivityRecords({
    entries: [entry],
    changeSets: options.changeSets ?? [],
    pending: options.pending ?? [],
    running: new Set(),
    hostProjectRoot: ROOT,
  });
}

function only(records: ActivityRecord[]): ActivityRecord {
  const [record] = records;
  if (record === undefined || records.length !== 1) {
    throw new Error(`expected one record, got ${records.length}`);
  }
  return record;
}

describe("the item of an activity row", () => {
  it("is what a stored call does, and the row names the action (fails a row that keeps no item)", () => {
    const row = toActivityRow(
      only(
        recordsOf(
          call("e1", "Edit", {
            file_path: `${ROOT}/src/a.ts`,
            old_string: "a",
            new_string: "b",
          }),
        ),
      ),
    );
    expect(row.tool).toBe("edit_file");
    expect(row.item).toEqual({
      type: "file_change",
      changes: [
        {
          path: `${ROOT}/src/a.ts`,
          edit: {
            type: "replace",
            steps: [{ oldText: "a", newText: "b", replaceAll: false }],
          },
        },
      ],
    });
    expect(row).not.toHaveProperty("args");
  });

  it("reads a Codex call by Codex's own name (fails a Codex call read as an unknown tool)", () => {
    const row = only(
      recordsOf(call("c1", "commandExecution", { command: "pnpm build" })),
    );
    expect(row.tool).toBe("run_command");
    expect(row.item).toEqual({ type: "command", command: "pnpm build" });
    expect(row.target).toBe("pnpm build");
    expect(row.kind).toBe("command");
  });

  it("names the target of a Codex file change by its path, as a Claude edit's file_path does (fails a target read from file_path alone)", () => {
    const row = only(
      recordsOf(
        call("f1", "fileChange", { path: `${ROOT}/src/a.ts`, kind: "update" }),
      ),
    );
    expect([row.tool, row.target, row.kind]).toEqual([
      "edit_file",
      "src/a.ts",
      "edit",
    ]);
    expect(row.item).toMatchObject({ type: "file_change" });
  });

  it("names an MCP tool by its server on the item and by its own name on the row (fails a row that keeps the qualified name)", () => {
    const row = only(
      recordsOf(call("m1", "mcp__dms__builder_add_block", { page: "/p" })),
    );
    expect(row.tool).toBe("builder_add_block");
    expect(row.item).toEqual({
      type: "mcp_tool",
      server: "dms",
      tool: "builder_add_block",
      args: { page: "/p" },
    });
  });

  it("reads a Builder call logged under its bare name as that Builder tool, a change of the project (fails a bare name read as an unknown tool)", () => {
    const row = only(
      recordsOf(call("m2", "builder_delete_page", { pageRef: "/orders" })),
    );
    expect(row.item).toEqual({
      type: "mcp_tool",
      server: "dms",
      tool: "builder_delete_page",
      args: { pageRef: "/orders" },
    });
    expect(row.category).toContain("changed");
  });
});

describe("the item of an activity row no tool call made", () => {
  it("is absent on an undo row, which no provider called (fails a row that invents an item)", () => {
    const undone: ChangeSetRecord = {
      id: "cs-1",
      number: 1,
      conversationId: "c1",
      title: "Edit",
      createdAtMs: NOW,
      agent: "claude",
      scope: "vibe",
      isAutoFix: false,
      overlapped: false,
      files: [],
      added: 0,
      removed: 0,
      typecheck: "passed",
      approvalsNeeded: 0,
      builderOps: 0,
      state: "undone",
      beforeTree: "a",
      afterTree: "b",
      stateLog: [{ state: "undone", atMs: NOW + 1000, by: "Camille" }],
    };
    const row = only(recordsOf([], { changeSets: [undone] }));
    expect(row.tool).toBe("UndoChangeSet");
    expect(toActivityRow(row)).not.toHaveProperty("item");
  });

  it("is read from the arguments of an approval no call carries, a Codex patch's files included (fails an approval row read from its tool name alone)", () => {
    const row = only(
      recordsOf([
        {
          role: "permission",
          content: "",
          toolName: "fileChange",
          requestId: "q1",
          decision: "denied",
          allowedBy: "denied",
          kind: "edit",
          args: {
            changes: [
              { path: `${ROOT}/src/a.ts`, kind: "update", diff: "" },
              { path: `${ROOT}/src/b.ts`, kind: "update", diff: "" },
            ],
          },
          requestedAtMs: NOW,
          timestampMs: NOW + 20,
        },
      ]),
    );
    expect(row.target).toBe("src/a.ts");
    expect(row.item).toMatchObject({
      type: "file_change",
      changes: [{ path: `${ROOT}/src/a.ts` }, { path: `${ROOT}/src/b.ts` }],
    });
  });

  it("is the item of a pending request itself (fails a pending row read from its bare name)", () => {
    const request: PendingRequest = {
      conversationId: "c1",
      requestId: "q2",
      toolName: "commandExecution",
      args: { command: "pnpm add dayjs" },
      item: { type: "command", command: "pnpm add dayjs" },
      summary: "Run shell command: pnpm add dayjs",
      kind: "command",
      alwaysAsk: false,
      preview: { type: "command", command: "pnpm add dayjs", cwd: ROOT },
      ruleOptions: [],
      createdAtMs: NOW,
      expiresAtMs: NOW + 60_000,
    };
    const row = only(recordsOf([], { pending: [request] }));
    expect(row.item).toEqual({ type: "command", command: "pnpm add dayjs" });
    expect(row.result).toBe("pending");
  });
});

describe("the target an activity row names", () => {
  const ROOT = "/project";

  it("is read off the item, whatever its provider named the arguments (fails a target read from Claude's argument names)", () => {
    expect(
      activityTarget({ type: "command", command: "pnpm test" }, ROOT),
    ).toBe("pnpm test");
    expect(
      activityTarget({ type: "file_read", path: "/project/src/a.ts" }, ROOT),
    ).toBe("src/a.ts");
    expect(
      activityTarget(
        { type: "file_search", scope: "contents", pattern: "TODO", path: "" },
        ROOT,
      ),
    ).toBe("TODO");
  });

  it("is the first argument of an MCP tool that names a page, a table or a path (fails an MCP call drawn with no target)", () => {
    const item = {
      type: "mcp_tool",
      server: "dms",
      tool: "builder_delete_page",
      args: { pageRef: "/orders" },
    } as const;
    expect(activityTarget(item, ROOT)).toBe("/orders");
  });
});

describe("the edit an activity record shows when no change set holds its diff", () => {
  const diffOf = (toolName: string, args: JsonValue) =>
    diffFromArgs(only(recordsOf(call("d1", toolName, args))));

  it("shows a Write as every line it writes, and an Edit as the lines it replaces (fails a Write read as a replacement)", () => {
    expect(
      diffOf("Write", { file_path: "src/a.ts", content: "x\n" })?.[0]?.hunks[0]
        ?.lines,
    ).toEqual([{ kind: "add", text: "x", newLine: 1 }]);
    expect(
      diffOf("Edit", {
        file_path: "src/a.ts",
        old_string: "a",
        new_string: "b",
      })?.[0]?.hunks[0]?.lines,
    ).toEqual([
      { kind: "remove", text: "a", oldLine: 1 },
      { kind: "add", text: "b", newLine: 1 },
    ]);
  });

  it("shows nothing for a patch Codex reported without its diff, or a call that is no file change (fails a diff drawn from a command)", () => {
    expect(
      diffOf("fileChange", { path: "src/a.ts", kind: "update" }),
    ).toBeUndefined();
    expect(diffOf("Bash", { command: "echo", content: "x" })).toBeUndefined();
  });
});

describe("the tool an activity row names", () => {
  function conversationOf(
    id: string,
    provider: "claude" | "codex",
    messages: StoredMessage[],
  ): ConversationEntry {
    return {
      id,
      title: id,
      conversation: {
        createdAtMs: NOW,
        updatedAtMs: NOW,
        provider,
        messages,
      },
    };
  }

  it("is the same for one action whichever provider ran it, so one Tool filter value lists both (fails a row named by its provider's tool name)", () => {
    const records = buildActivityRecords({
      entries: [
        conversationOf("claude-run", "claude", [
          ...call("b1", "Bash", { command: "pnpm lint" }),
          ...call("e1", "Edit", {
            file_path: `${ROOT}/src/a.ts`,
            old_string: "a",
            new_string: "b",
          }),
        ]),
        conversationOf("codex-run", "codex", [
          ...call("x1", "commandExecution", { command: "pnpm lint" }),
          ...call("f1", "fileChange", {
            path: `${ROOT}/src/a.ts`,
            kind: "update",
          }),
        ]),
      ],
      changeSets: [],
      pending: [],
      running: new Set(),
      hostProjectRoot: ROOT,
    });
    const tools = (agent: string) =>
      records
        .filter((record) => record.agent === agent)
        .map((record) => record.tool)
        .sort();
    expect(tools("codex")).toEqual(tools("claude"));
    const filtered = queryActivity(records, {
      offset: 0,
      limit: 10,
      hideReadOnly: false,
      tool: "run_command",
    });
    expect(filtered.results.map((row) => row.agent).sort()).toEqual([
      "claude",
      "codex",
    ]);
  });
});

describe("reading the log again", () => {
  const entry = (messages: StoredMessage[]): ConversationEntry => ({
    id: "c1",
    title: "Build a page",
    conversation: { createdAtMs: NOW, updatedAtMs: NOW, messages },
  });
  const read = (
    messages: StoredMessage[],
    hostProjectRoot: string,
  ): ActivityRecord =>
    only(
      buildActivityRecords({
        entries: [entry(messages)],
        changeSets: [],
        pending: [],
        running: new Set(["c1"]),
        hostProjectRoot,
      }),
    );

  it("parses a stored call once (fails when every read parses every call again)", () => {
    const messages = call("a", "Read", { file_path: "/srv/app/src/a.ts" });
    const first = read(messages, ROOT);
    const parse = vi.spyOn(JSON, "parse");
    try {
      expect(read(messages, ROOT)).toEqual(first);
      expect(parse).not.toHaveBeenCalled();
    } finally {
      parse.mockRestore();
    }
  });

  it("shows the result a call got since the last read (fails when the whole row is kept)", () => {
    const [use, result] = call("a", "Read", { file_path: "/srv/app/src/a.ts" });
    if (use === undefined || result === undefined) throw new Error("no call");
    expect(read([use], ROOT).result).toBe("pending");
    expect(read([use, result], ROOT).result).toBe("done");
  });

  it("names the target from the project it is read for (fails when a target outlives its project root)", () => {
    const messages = call("a", "Read", { file_path: "/srv/app/src/a.ts" });
    expect(read(messages, "/srv").target).toBe("app/src/a.ts");
    expect(read(messages, ROOT).target).toBe("src/a.ts");
  });
});
