import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { createMcpHttpRegistry } from "../../src/mcp/http-binding.js";
import type { RegistryClient } from "../../src/pages/registry-client.js";
import {
  createHostSocketRegistry,
  type HostSocketRegistry,
} from "../../src/server/host-socket-registry.js";
import { createHttpServer } from "../../src/server/http.js";
import {
  createNavigationCompleter,
  type NavigationCompleter,
} from "../../src/server/navigation-completer.js";
import { attachWsServer } from "../../src/server/ws.js";
import { createConversationStore } from "../../src/state/conversations.js";
import { createHostState, type HostState } from "../../src/state/host-state.js";
import { createStore } from "../../src/state/store.js";
import { buildInertStaticMcpDeps } from "./provider-runner.js";
import { HOST_ROOT, waitForOpen } from "./ws-harness.js";

const ARBITRARY_PORT = 0;
const WS_PATH = "/ws";
const WS_HOST = "127.0.0.1";
const STATE_FILE_NAME = "state.json";

export interface HostWsServerOptions {
  tmpPrefix: string;
  clientToken: string;
  registry?: RegistryClient;
  hostState?: HostState;
}

export interface HostWsServerHandle {
  port: number;
  hostState: HostState;
  hostSocketRegistry: HostSocketRegistry;
  navigationCompleter: NavigationCompleter;
  openClient: () => Promise<WebSocket>;
  close: () => Promise<void>;
}

/** HTTP + WS sidecar server wired for host-socket integration tests without provider startup. */
export async function startHostWsServer(
  options: HostWsServerOptions,
): Promise<HostWsServerHandle> {
  const tmpDir = await mkdtemp(join(tmpdir(), options.tmpPrefix));
  const store = createStore({ filePath: join(tmpDir, STATE_FILE_NAME) });
  const conversationStore = createConversationStore({ store });
  await conversationStore.loadFromDisk();
  const { server, port } = await createHttpServer({
    hostProjectRoot: process.cwd(),
    clientToken: options.clientToken,
    port: ARBITRARY_PORT,
  });
  const hostState = options.hostState ?? createHostState();
  const hostSocketRegistry = createHostSocketRegistry();
  const navigationCompleter = createNavigationCompleter();
  const baseDeps = buildInertStaticMcpDeps(HOST_ROOT);
  const mcpDeps = {
    ...baseDeps,
    registry: options.registry ?? baseDeps.registry,
  };
  const ws = attachWsServer(server, {
    isDevelopment: true,
    providerRuntime: {
      stateDir: join(tmpdir(), "dms-assistant-ws-stub"),
      mcpHttpRegistry: createMcpHttpRegistry(),
      getMcpUrl: () => "http://127.0.0.1:1/mcp",
    },
    clientToken: options.clientToken,
    hostProjectRoot: HOST_ROOT,
    conversationStore,
    mcpDeps,
    logsClient: { getLogs: async () => [] },
    hostState,
    hostSocketRegistry,
    navigationCompleter,
  });
  return {
    port,
    hostState,
    hostSocketRegistry,
    navigationCompleter,
    openClient: async () => {
      const client = new WebSocket(`ws://${WS_HOST}:${port}${WS_PATH}`, {
        headers: { Authorization: `Bearer ${options.clientToken}` },
      });
      await waitForOpen(client);
      return client;
    },
    close: async () => {
      await ws.close();
      await conversationStore.flush();
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
      await rm(tmpDir, { recursive: true, force: true });
    },
  };
}
