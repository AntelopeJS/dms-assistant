import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type WebSocket from "ws";
import { PERMISSION_DECISIONS } from "../../src/constants/permissions.js";
import { MAX_QUEUED_MESSAGES } from "../../src/protocol/messages.js";
import { PROVIDER_FIXTURES } from "../helpers/provider-fixtures.js";
import {
  createCollector,
  openChat,
  sendHello,
  sendUserMessage,
  sendWire,
  startWsHarness,
  type WireCollector,
  type WireMessage,
  type WsHarness,
} from "../helpers/ws-harness.js";
import { setBuilderAvailable } from "../../src/builder/capability.js";

const CONVERSATION_ID = "conv-queue-1";
const ATTACHED_DATA = "QUJDREVGR0g=";
const WAIT_TIMEOUT_MS = 20_000;
const TEST_TIMEOUT_MS = 30_000;

const queueSize = (msg: WireMessage): number => msg.items?.length ?? 0;
const itemIds = (msg: WireMessage): string[] =>
  (msg.items ?? []).map((item) => item.id);

function enqueue(socket: WebSocket, id: string, content: string): void {
  sendWire(socket, {
    type: "queue_enqueue",
    conversationId: CONVERSATION_ID,
    item: { id, content },
  });
}

function approve(socket: WebSocket, permission: WireMessage): void {
  sendWire(socket, {
    type: "permission_response",
    conversationId: CONVERSATION_ID,
    requestId: permission.requestId,
    decision: PERMISSION_DECISIONS.ALLOW_ONCE,
  });
}

/**
 * Both providers replay a turn that stops on an approval request, which is what
 * holds the drain lock open while the queue is exercised.
 */
async function startPausedTurn(
  socket: WebSocket,
): Promise<{ collector: WireCollector; permission: WireMessage }> {
  const collector = createCollector(socket, WAIT_TIMEOUT_MS);
  sendHello(socket, CONVERSATION_ID);
  sendUserMessage(socket, CONVERSATION_ID, "go");
  const permission = await collector.next(
    (e) => e.type === "permission_request",
  );
  return { collector, permission };
}

beforeAll(() => {
  setBuilderAvailable(false);
});

describe.each(PROVIDER_FIXTURES)(
  "queue protocol while a turn holds the drain lock on $name",
  (fixture) => {
    let harness: WsHarness | undefined;
    let client: WebSocket | undefined;

    afterEach(async () => {
      client?.close();
      client = undefined;
      fixture.reset();
      await harness?.close();
      harness = undefined;
    });

    it(
      "enqueues, orders, and cancels while paused, then drains after approval",
      async () => {
        fixture.use("permission");
        harness = await startWsHarness({ provider: fixture.name });
        client = await openChat(harness.port);
        const { collector, permission } = await startPausedTurn(client);

        enqueue(client, "A", "first");
        const afterA = await collector.next(
          (e) => e.type === "queue_state" && queueSize(e) === 1,
        );
        expect(itemIds(afterA)).toEqual(["A"]);

        enqueue(client, "B", "second");
        const afterB = await collector.next(
          (e) => e.type === "queue_state" && queueSize(e) === 2,
        );
        expect(itemIds(afterB)).toEqual(["A", "B"]);

        sendWire(client, {
          type: "queue_cancel",
          conversationId: CONVERSATION_ID,
          id: "A",
        });
        const afterCancel = await collector.next(
          (e) =>
            e.type === "queue_state" &&
            queueSize(e) === 1 &&
            itemIds(e)[0] === "B",
        );
        expect(itemIds(afterCancel)).toEqual(["B"]);

        approve(client, permission);
        const echo = await collector.next(
          (e) => e.type === "user_message_echo" && e.content === "second",
        );
        expect(echo.content).toBe("second");
        await collector.next(
          (e) => e.type === "queue_state" && queueSize(e) === 0,
        );
      },
      TEST_TIMEOUT_MS,
    );

    it(
      "tells the chat which follow-up a full queue did not take, and lists attachments without their bytes (fails a queue that drops it silently, or sends each file back on every change)",
      async () => {
        fixture.use("permission");
        harness = await startWsHarness({ provider: fixture.name });
        client = await openChat(harness.port);
        const { collector } = await startPausedTurn(client);
        const file = { name: "a.png", mimeType: "image/png", size: 3 };
        sendWire(client, {
          type: "queue_enqueue",
          conversationId: CONVERSATION_ID,
          item: {
            id: "file",
            content: "see it",
            attachments: [{ ...file, data: ATTACHED_DATA }],
          },
        });
        for (let i = 1; i <= MAX_QUEUED_MESSAGES; i += 1) {
          enqueue(client, `q${i}`, `follow-up ${i}`);
        }
        const notice = await collector.next((e) => e.type === "notice");
        expect(notice.notice).toMatchObject({
          kind: "queue_full",
          summary: `follow-up ${MAX_QUEUED_MESSAGES}`,
        });
        const last = await collector.next(
          (e) =>
            e.type === "queue_state" &&
            collector.events.indexOf(e) > collector.events.indexOf(notice),
        );
        expect(queueSize(last)).toBe(MAX_QUEUED_MESSAGES);
        expect(last.items?.[0]).toMatchObject({ attachments: [file] });
        expect(JSON.stringify(collector.events)).not.toContain(ATTACHED_DATA);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      "folds a concurrent immediate message into the queue (no parallel drain)",
      async () => {
        fixture.use("permission");
        harness = await startWsHarness({ provider: fixture.name });
        client = await openChat(harness.port);
        const { collector, permission } = await startPausedTurn(client);

        sendUserMessage(client, CONVERSATION_ID, "stray immediate");
        const queued = await collector.next(
          (e) =>
            e.type === "queue_state" &&
            (e.items ?? []).some((item) => item.content === "stray immediate"),
        );
        expect(queueSize(queued)).toBe(1);
        expect(
          collector.events.filter((e) => e.type === "permission_request"),
        ).toHaveLength(1);

        approve(client, permission);
        const { conversationStore } = harness;
        await vi.waitFor(() => {
          const asked = conversationStore
            .get(CONVERSATION_ID)
            ?.messages.filter((message) => message.role === "user")
            .map((message) => message.content);
          expect(asked).toEqual(["go", "stray immediate"]);
        }, WAIT_TIMEOUT_MS);
      },
      TEST_TIMEOUT_MS,
    );
  },
);

describe.each(PROVIDER_FIXTURES)(
  "turn failure delivery on $name",
  (fixture) => {
    let harness: WsHarness | undefined;
    let client: WebSocket | undefined;

    afterEach(async () => {
      client?.close();
      client = undefined;
      fixture.reset();
      await harness?.close();
      harness = undefined;
    });

    it(
      "delivers run_error (not a hang) when the turn fails",
      async () => {
        fixture.use("failing");
        harness = await startWsHarness({ provider: fixture.name });
        client = await openChat(harness.port);
        const collector = createCollector(client, WAIT_TIMEOUT_MS);
        sendHello(client, CONVERSATION_ID);
        sendUserMessage(client, CONVERSATION_ID, "boom");
        const failure = await collector.next((e) => e.type === "run_error");
        expect(failure.error).toEqual(expect.any(String));
      },
      TEST_TIMEOUT_MS,
    );
  },
);
