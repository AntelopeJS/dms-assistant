import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type WebSocket from "ws";
import { setBuilderAvailable } from "../../src/builder/capability.js";
import { PROVIDER_FIXTURES } from "../helpers/provider-fixtures.js";
import {
  createCollector,
  developmentOwner,
  isTerminal,
  openChat,
  sendHello,
  sendUserMessage,
  sendWire,
  startWsHarness,
  type WireCollector,
  type WsHarness,
} from "../helpers/ws-harness.js";

const WAIT_TIMEOUT_MS = 20_000;
const TEST_TIMEOUT_MS = 30_000;
const SETTLE_MS = 300;
const FOLLOW_UP = "then publish it";
const OWNER = developmentOwner("u-camille", "Camille");
const ELSEWHERE = { ...OWNER, tenantId: "tenant-b" };

interface PausedChat {
  socket: WebSocket;
  collector: WireCollector;
}

beforeAll(() => {
  setBuilderAvailable(false);
});

describe.each(PROVIDER_FIXTURES)(
  "a user whose rights change while their turn runs on $name",
  (fixture) => {
    let harness: WsHarness | undefined;
    const sockets: WebSocket[] = [];

    afterEach(async () => {
      for (const socket of sockets.splice(0)) socket.close();
      fixture.reset();
      await harness?.close();
      harness = undefined;
    });

    async function pausedChat(
      port: number,
      actor: typeof OWNER,
      conversationId: string,
    ): Promise<PausedChat> {
      const socket = await openChat(port);
      sockets.push(socket);
      const collector = createCollector(socket, WAIT_TIMEOUT_MS);
      sendWire(socket, { type: "actor", ...actor });
      sendHello(socket, conversationId);
      sendUserMessage(socket, conversationId, "go");
      await collector.next((e) => e.type === "permission_request");
      sendWire(socket, {
        type: "queue_enqueue",
        conversationId,
        item: { id: "q1", content: FOLLOW_UP },
      });
      await collector.next(
        (e) => e.type === "queue_state" && e.items?.length === 1,
      );
      return { socket, collector };
    }

    const isQueued = (current: WsHarness, conversationId: string): boolean =>
      current.bridge.services?.pendingQueue.get(conversationId).length === 1;

    it(
      "stops their turn and drops their follow-ups once they lost a mode, in that tenant alone (fails a sidecar that drains what was queued before)",
      async () => {
        fixture.use("permission");
        harness = await startWsHarness({ provider: fixture.name });
        const { socket, collector } = await pausedChat(
          harness.port,
          OWNER,
          "c-lost",
        );
        await pausedChat(harness.port, ELSEWHERE, "c-elsewhere");
        sendWire(socket, {
          type: "actor",
          ...OWNER,
          isOwner: false,
          modes: ["analyst"],
        });
        await collector.next(isTerminal);
        await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
        expect(harness.bridge.services?.turns.runningIds()).toEqual([
          "c-elsewhere",
        ]);
        expect(isQueued(harness, "c-lost")).toBe(false);
        expect(isQueued(harness, "c-elsewhere")).toBe(true);
        const asked = harness.conversationStore
          .get("c-lost")
          ?.messages.filter((m) => m.role === "user");
        expect(asked?.map((m) => m.content)).toEqual(["go"]);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      "leaves their work alone when they keep every mode they had (fails a sidecar that stops it on any new actor frame)",
      async () => {
        fixture.use("permission");
        harness = await startWsHarness({ provider: fixture.name });
        const { socket } = await pausedChat(harness.port, OWNER, "c-kept");
        sendWire(socket, { type: "actor", ...OWNER, isOwner: false });
        await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
        expect(harness.bridge.services?.turns.runningIds()).toEqual(["c-kept"]);
        expect(isQueued(harness, "c-kept")).toBe(true);
      },
      TEST_TIMEOUT_MS,
    );
  },
);
