import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type WebSocket from "ws";
import { buildNavigateToPageTool } from "../../src/mcp/tools/navigate-to-page.js";
import { rawDataToText } from "../../src/server/raw-data.js";
import {
  type HostWsServerHandle,
  startHostWsServer,
} from "../helpers/host-ws-harness.js";
import { parseWireMessage, type WireMessage } from "../helpers/ws-harness.js";

const CLIENT_TOKEN = "host-navigation-test-credential";
const TMP_PREFIX = "dms-assistant-host-cmd-navigate-";
const SETTLE_DELAY_MS = 50;
const NAVIGATE_TARGET = "/dashboard/settings";

function waitForMessage(socket: WebSocket): Promise<WireMessage> {
  return new Promise((resolveMsg) => {
    socket.once("message", (data) => {
      const raw = rawDataToText(data);
      resolveMsg(parseWireMessage(raw));
    });
  });
}

function settle(): Promise<void> {
  return new Promise((resolveSettle) =>
    setTimeout(resolveSettle, SETTLE_DELAY_MS),
  );
}

function sendHostHello(socket: WebSocket): void {
  socket.send(JSON.stringify({ type: "hello", role: "host" }));
}

function navigateTool(handle: HostWsServerHandle, currentPage = "unknown") {
  return buildNavigateToPageTool({
    sendToHost: (event) => handle.hostSocketRegistry.send(event, () => true),
    waitForLanding: (path, timeoutMs) =>
      handle.navigationCompleter.waitFor(null, path, timeoutMs),
    registry: {
      getRegistry: async () => [],
      getStaleSinceMs: () => null,
      invalidate: () => {},
    },
    getCurrentPage: () => ({ path: currentPage }),
  });
}

function registerReportCases(getHandle: () => HostWsServerHandle): void {
  it("does not throw when no host is connected", async () => {
    const handle = getHandle();
    const toolDef = navigateTool(handle);
    const handlerPromise = toolDef.handler({ path: "/x" });
    await settle();
    handle.navigationCompleter.complete(null, "/x");
    const result = await handlerPromise;
    expect(result.content[0]?.text).toContain("/x");
  });

  it("hands the tool the block report the host sends over its socket", async () => {
    const handle = getHandle();
    const client = await handle.openClient();
    sendHostHello(client);
    await settle();
    const incoming = waitForMessage(client);
    const toolDef = navigateTool(handle, NAVIGATE_TARGET);
    const handlerPromise = toolDef.handler({ path: NAVIGATE_TARGET });
    await incoming;
    client.send(
      JSON.stringify({
        type: "host_navigation_complete",
        path: NAVIGATE_TARGET,
        blocksWithinMs: 15_000,
      }),
    );
    client.send(
      JSON.stringify({
        type: "host_page_blocks",
        path: NAVIGATE_TARGET,
        status: "settled",
        checked: 2,
        blocks: [{ path: "revenue", type: "ChartCard", state: "empty" }],
      }),
    );
    const result = await handlerPromise;
    client.close();
    expect(result.content[0]?.text).toContain("revenue (ChartCard)");
  });
}

describe("navigate_to_page → host_command_navigate over host WS", () => {
  let handle: HostWsServerHandle;

  beforeEach(async () => {
    handle = await startHostWsServer({
      tmpPrefix: TMP_PREFIX,
      clientToken: CLIENT_TOKEN,
    });
  });

  afterEach(async () => {
    await handle.close();
  });

  it("delivers the navigate event to the registered host socket", async () => {
    const client = await handle.openClient();
    sendHostHello(client);
    await settle();
    const incoming = waitForMessage(client);
    const toolDef = navigateTool(handle);
    const handlerPromise = toolDef.handler({ path: NAVIGATE_TARGET });
    const received = await incoming;
    handle.navigationCompleter.complete(null, NAVIGATE_TARGET);
    await handlerPromise;
    client.close();
    expect(received).toEqual({
      type: "host_command_navigate",
      path: NAVIGATE_TARGET,
    });
  });

  it("reaches the dashboard's one socket, which is the chat as well as the host", async () => {
    const client = await handle.openClient();
    const received: unknown[] = [];
    client.on("message", (data) =>
      received.push(JSON.parse(rawDataToText(data))),
    );
    sendHostHello(client);
    client.send(
      JSON.stringify({
        type: "hello",
        role: "chat",
        conversationId: "conv-dashboard-tab",
      }),
    );
    await settle();
    const toolDef = navigateTool(handle);
    const handlerPromise = toolDef.handler({ path: NAVIGATE_TARGET });
    await settle();
    handle.navigationCompleter.complete(null, NAVIGATE_TARGET);
    await handlerPromise;
    client.close();
    expect(received).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "settings_update" }),
        expect.objectContaining({
          type: "queue_state",
          conversationId: "conv-dashboard-tab",
        }),
        { type: "host_command_navigate", path: NAVIGATE_TARGET },
      ]),
    );
  });

  registerReportCases(() => handle);
});
