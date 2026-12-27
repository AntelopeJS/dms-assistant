import { describe, expect, it } from "vitest";
import type { AnyServerEventType } from "../../src/protocol/events.js";
import { createLiveTurnStore } from "../../src/server/live-turns.js";

const CONVERSATION_ID = "conv-1";

function chunk(text: string): AnyServerEventType {
  return {
    type: "assistant_message_chunk",
    conversationId: CONVERSATION_ID,
    text,
  };
}

function toolStart(): AnyServerEventType {
  return {
    type: "tool_call_start",
    conversationId: CONVERSATION_ID,
    callId: "call-1",
    toolName: "Read",
    args: {},
    item: { type: "file_read", path: "a.ts" },
  };
}

function textsOf(events: AnyServerEventType[] | null): string[] {
  if (events === null) return [];
  return events.flatMap((event) =>
    event.type === "assistant_message_chunk" ? [event.text] : [],
  );
}

describe("live turn store", () => {
  it("replays appended events between begin and end", () => {
    const store = createLiveTurnStore();
    expect(store.replay(CONVERSATION_ID)).toBeNull();
    store.begin(CONVERSATION_ID);
    store.append(CONVERSATION_ID, chunk("a"));
    store.append(CONVERSATION_ID, chunk("b"));
    expect(textsOf(store.replay(CONVERSATION_ID))).toEqual(["ab"]);
    store.end(CONVERSATION_ID);
    expect(store.replay(CONVERSATION_ID)).toBeNull();
  });

  it("keeps the text before and after a tool call apart", () => {
    const store = createLiveTurnStore();
    const tool = toolStart();
    store.begin(CONVERSATION_ID);
    for (const event of [chunk("a"), chunk("b"), tool, chunk("c")]) {
      store.append(CONVERSATION_ID, event);
    }
    expect(store.replay(CONVERSATION_ID)).toEqual([
      chunk("ab"),
      tool,
      chunk("c"),
    ]);
  });

  it("joins text without changing the event it was given", () => {
    const store = createLiveTurnStore();
    const first = chunk("a");
    store.begin(CONVERSATION_ID);
    store.append(CONVERSATION_ID, first);
    store.append(CONVERSATION_ID, chunk("b"));
    expect(store.replay(CONVERSATION_ID)).toEqual([chunk("ab")]);
    expect(first).toEqual(chunk("a"));
  });

  it("begin resets the buffer", () => {
    const store = createLiveTurnStore();
    store.begin(CONVERSATION_ID);
    store.append(CONVERSATION_ID, chunk("old"));
    store.begin(CONVERSATION_ID);
    expect(store.replay(CONVERSATION_ID)).toEqual([]);
  });
});
