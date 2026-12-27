import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createCollector,
  developmentOwner,
  openChat,
  sendWire,
  startWsHarness,
  type WireMessage,
  type WsHarness,
} from "../helpers/ws-harness.js";

const CONVERSATION_ID = "conv-return";
const WAIT_TIMEOUT_MS = 15_000;

describe("a chat that comes back to its conversation", () => {
  let harness: WsHarness;

  beforeEach(async () => {
    harness = await startWsHarness({ provider: "claude", withProject: false });
    for (const content of ["first", "second"]) say(content);
  });

  afterEach(async () => {
    await harness.close();
  });

  function say(content: string): void {
    harness.conversationStore.claim(CONVERSATION_ID, "u1");
    harness.conversationStore.appendMessage(CONVERSATION_ID, {
      role: "user",
      content,
      timestampMs: 1,
    });
  }

  async function snapshotFor(holds?: {
    count: number;
    digest: unknown;
  }): Promise<WireMessage> {
    const socket = await openChat(harness.port);
    const events = createCollector(socket, WAIT_TIMEOUT_MS);
    sendWire(socket, { type: "actor", ...developmentOwner("u1", "Camille") });
    sendWire(socket, {
      type: "hello",
      role: "chat",
      conversationId: CONVERSATION_ID,
      holds,
    });
    const snapshot = await events.next(
      (e) => e.type === "conversation_snapshot",
    );
    socket.close();
    return snapshot;
  }

  const contentsOf = (snapshot: WireMessage) =>
    snapshot.messages?.map((message) => message.content);

  it("is sent only the messages that follow those it holds (fails when a return sends the whole transcript again)", async () => {
    const { digest } = await snapshotFor();
    say("third");
    const back = await snapshotFor({ count: 2, digest });
    expect(contentsOf(back)).toEqual(["third"]);
    expect(back.after).toBe(2);
    const again = await snapshotFor({ count: 3, digest: back.digest });
    expect(contentsOf(again)).toEqual([]);
  });

  it("is sent the whole transcript when a message it holds has changed (fails when only the count is compared)", async () => {
    const { digest } = await snapshotFor();
    harness.conversationStore.patchMessages(
      CONVERSATION_ID,
      (message) => message.content === "first",
      { changeSetId: "cs-1" },
    );
    const back = await snapshotFor({ count: 2, digest });
    expect(contentsOf(back)).toEqual(["first", "second"]);
    expect(back.after).toBeUndefined();
  });
});
