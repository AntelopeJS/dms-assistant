import { describe, expect, it } from "vitest";
import {
  type ActivityRecord,
  buildActivityRecords,
  RUN_SAVED_PROMPT_TOOL_NAME,
} from "../../src/audit/activity.js";
import { queryActivity } from "../../src/audit/activity-query.js";
import { parseActivityQuery } from "../../src/server/http-params.js";
import type { ConversationEntry } from "../../src/state/conversations.js";
import type {
  ConversationOrigin,
  StoredMessage,
} from "../../src/state/types.js";

const NOW = Date.UTC(2026, 11, 7, 9);
const SCHEDULED: ConversationOrigin = {
  kind: "scheduled",
  promptId: "p-weekly",
  promptName: "Weekly sales",
};
const SAVED: ConversationOrigin = {
  kind: "saved",
  promptId: "p-stock",
  promptName: "Low stock",
};

function message(
  role: StoredMessage["role"],
  offsetMs: number,
  content: string = role,
): StoredMessage {
  return { role, content, timestampMs: NOW + offsetMs };
}

function recordsOf(
  messages: StoredMessage[],
  origin: ConversationOrigin | undefined,
  isRunning = false,
): ActivityRecord[] {
  const entry: ConversationEntry = {
    id: "c-run",
    title: "Weekly sales",
    conversation: {
      createdAtMs: NOW,
      updatedAtMs: NOW,
      provider: "claude",
      messages,
    },
  };
  if (origin !== undefined) entry.conversation.origin = origin;
  return buildActivityRecords({
    entries: [entry],
    changeSets: [],
    pending: [],
    running: new Set(isRunning ? ["c-run"] : []),
    hostProjectRoot: "/srv/app",
  });
}

function promptRuns(records: ActivityRecord[]): ActivityRecord[] {
  return records.filter((r) => r.tool === RUN_SAVED_PROMPT_TOOL_NAME);
}

describe("the activity row of a saved prompt's run", () => {
  it("is one row at the first request, naming the prompt, the provider and the schedule, read-only and in prompt_runs (fails a builder that logs no run, or one per request)", () => {
    const records = recordsOf(
      [
        message("user", 0),
        message("assistant", 500),
        message("user", 1000),
        message("assistant", 1500),
      ],
      SCHEDULED,
    );
    expect(promptRuns(records)).toEqual([
      expect.objectContaining({
        id: "c-run:prompt-run",
        timestampMs: NOW,
        tool: "RunSavedPrompt",
        target: "Weekly sales",
        agent: "claude",
        allowedBy: "scheduled",
        result: "done",
        isReadOnly: true,
        category: ["prompt_runs"],
        conversationId: "c-run",
        durationMs: 500,
      }),
    ]);
  });

  it("is allowed by the member for a run from the chat or the Prompts page, and is not read-only (fails a builder that calls every run scheduled)", () => {
    const [run] = promptRuns(
      recordsOf([message("user", 0), message("assistant", 10)], SAVED),
    );
    expect(run).toMatchObject({ allowedBy: "member", isReadOnly: false });
  });

  it("is pending while the first turn runs, and stays done once a later turn runs (fails a builder that reads the conversation's running state for every turn)", () => {
    const first = promptRuns(recordsOf([message("user", 0)], SCHEDULED, true));
    expect(first.map((r) => r.result)).toEqual(["pending"]);
    const later = promptRuns(
      recordsOf(
        [message("user", 0), message("assistant", 10), message("user", 20)],
        SCHEDULED,
        true,
      ),
    );
    expect(later.map((r) => r.result)).toEqual(["done"]);
  });

  it("failed when its first turn ended in an error, with the error as its detail and the failed category; a later turn's error leaves it done (fails a builder that reads the last turn)", () => {
    const [failed] = promptRuns(
      recordsOf(
        [message("user", 0), message("error", 30, "Provider unavailable")],
        SCHEDULED,
      ),
    );
    expect(failed).toMatchObject({
      result: "failed",
      resultDetail: "Provider unavailable",
      category: ["prompt_runs", "failed"],
    });
    const [done] = promptRuns(
      recordsOf(
        [
          message("user", 0),
          message("assistant", 10),
          message("user", 20),
          message("error", 30),
        ],
        SCHEDULED,
      ),
    );
    expect(done?.result).toBe("done");
  });

  it("is absent from a conversation no saved prompt started (fails a builder that logs every conversation as a run)", () => {
    expect(
      promptRuns(
        recordsOf([message("user", 0), message("assistant", 1)], undefined),
      ),
    ).toEqual([]);
  });

  it("is what the route's prompt_runs tab lists (fails a category parser that does not know prompt_runs and so lists every row)", () => {
    const records = recordsOf(
      [
        message("user", 0),
        {
          role: "tool_use",
          content: "{}",
          toolName: "mcp__dms__data_list_pages",
          callId: "call-1",
          timestampMs: NOW + 5,
        },
        {
          role: "tool_result",
          content: "{}",
          callId: "call-1",
          outcome: "done",
          allowedBy: "read_auto",
          timestampMs: NOW + 8,
        },
        message("assistant", 10),
      ],
      SCHEDULED,
    );
    expect(records).toHaveLength(2);
    const page = queryActivity(
      records,
      parseActivityQuery(new URLSearchParams("category=prompt_runs")),
    );
    expect(page.results.map((r) => r.tool)).toEqual(["RunSavedPrompt"]);
  });
});
