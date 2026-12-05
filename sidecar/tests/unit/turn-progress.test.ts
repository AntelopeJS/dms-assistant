import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunProgressEventType } from "../../src/protocol/events.js";
import type { ToolItem } from "../../src/protocol/tool-items.js";
import {
  startTurnProgress,
  type TurnProgress,
} from "../../src/server/turn-progress.js";
import { toolUse } from "../helpers/tool-items.js";

const CONVERSATION_ID = "conv-progress-1";
const HEARTBEAT_MS = 1_000;
const QUIET_MS = 2_500;
const WRITE: ToolItem = {
  type: "file_change",
  changes: [{ path: "", edit: { type: "write", content: "" } }],
};
const COMMAND: ToolItem = { type: "command", command: "" };

describe("turn progress reporting", () => {
  let sent: RunProgressEventType[];
  let progress: TurnProgress;

  beforeEach(() => {
    vi.useFakeTimers();
    sent = [];
    progress = startTurnProgress({
      conversationId: CONVERSATION_ID,
      send: (event) => sent.push(event),
      heartbeatMs: HEARTBEAT_MS,
    });
  });

  afterEach(() => {
    progress.stop();
    vi.useRealTimers();
  });

  it("reports the turn as soon as it starts", () => {
    expect(sent).toEqual([
      {
        type: "run_progress",
        conversationId: CONVERSATION_ID,
        activity: "thinking",
        elapsedMs: 0,
        idleMs: 0,
      },
    ]);
  });

  it("reports a change of activity at once, and only once", () => {
    progress.observe({ type: "activity", kind: "writing", item: WRITE });
    progress.observe({ type: "activity", kind: "writing" });
    progress.observe({ type: "activity", kind: "writing" });
    expect(sent.map((event) => [event.activity, event.item])).toEqual([
      ["thinking", undefined],
      ["writing", WRITE],
    ]);
  });

  it("reports the next tool of the same activity (fails a change read from the activity alone)", () => {
    progress.observe({ type: "activity", kind: "tool", item: WRITE });
    progress.observe({ type: "activity", kind: "tool", item: COMMAND });
    expect(sent.map((event) => event.item)).toEqual([
      undefined,
      WRITE,
      COMMAND,
    ]);
  });

  it("carries a retry's own text, and no tool", () => {
    progress.observe({ type: "activity", kind: "retrying", detail: "2/5" });
    expect(sent.at(-1)).toMatchObject({ activity: "retrying", detail: "2/5" });
    expect(sent.at(-1)).not.toHaveProperty("item");
  });

  it("follows tools and streamed text", () => {
    progress.observe(toolUse("call-1", "Bash", { command: "pnpm test" }));
    progress.observe({
      type: "tool_result",
      callId: "call-1",
      result: "ok",
      isError: false,
    });
    progress.observe({ type: "assistant_text_delta", text: "Done" });
    expect(sent.map((event) => [event.activity, event.item])).toEqual([
      ["thinking", undefined],
      ["tool", COMMAND],
      ["thinking", undefined],
      ["responding", undefined],
    ]);
  });

  it("reads a running tool's progress as the call it reports on", () => {
    progress.observe(toolUse("call-1", "Bash", { command: "pnpm test" }));
    progress.observe({ type: "activity", kind: "tool", item: COMMAND });
    expect(sent.map((event) => event.activity)).toEqual(["thinking", "tool"]);
  });

  it("keeps beating while nothing happens, with the time since the last activity", async () => {
    progress.observe({ type: "activity", kind: "writing", item: WRITE });
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    const heartbeats = sent.slice(2);
    expect(heartbeats).toHaveLength(2);
    expect(heartbeats.at(-1)).toMatchObject({
      activity: "writing",
      item: WRITE,
      elapsedMs: 2 * HEARTBEAT_MS,
      idleMs: 2 * HEARTBEAT_MS,
    });
  });

  it("stops beating once the turn is over", async () => {
    progress.stop();
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(sent).toHaveLength(1);
  });
});
