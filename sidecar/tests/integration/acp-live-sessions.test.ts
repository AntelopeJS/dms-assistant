import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  AgentProvider,
  ProviderSession,
} from "../../src/agent/provider.js";
import { UNKNOWN_PAGE_PATH } from "../../src/constants/host-state.js";
import {
  ACP_AGENT_NAMES,
  type AcpAgentName,
} from "../../src/constants/acp-agents.js";
import { ACP_MAX_LIVE_SESSIONS } from "../../src/constants/acp.js";
import {
  createMcpHttpRegistry,
  type McpHttpRegistry,
} from "../../src/mcp/http-binding.js";
import { createAcpProvider } from "../../src/providers/acp/provider.js";
import { resetMockAcp, useMockAcp } from "../helpers/acp-fixtures.js";
import { TEST_STOP_GRACES } from "../helpers/processes.js";
import { buildInertMcpDeps } from "../helpers/provider-runner.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";
import { requireValue } from "../helpers/ws-harness.js";

const TEST_TIMEOUT_MS = 30_000;

let dir: string;
let registry: McpHttpRegistry;
const opened: ProviderSession[] = [];
const teardowns: Promise<void>[] = [];
const disposed: string[] = [];

function providerOf(agent: AcpAgentName): AgentProvider {
  return createAcpProvider({
    agent,
    mcpHttpRegistry: registry,
    createMcpDeps: buildInertMcpDeps,
    getMcpUrl: () => "http://127.0.0.1:1/mcp",
    stopGraces: TEST_STOP_GRACES,
  });
}

async function open(
  provider: AgentProvider,
  conversationId: string,
): Promise<ProviderSession> {
  const session = await provider.createSession({
    conversationId,
    hostProjectRoot: dir,
    getCurrentPage: () => ({ path: UNKNOWN_PAGE_PATH }),
    settings: TURN_SETTINGS,
    onDisposed: (disposal) => {
      disposed.push(conversationId);
      teardowns.push(disposal);
    },
  });
  opened.push(session);
  return session;
}

beforeEach(async () => {
  useMockAcp();
  dir = await mkdtemp(join(tmpdir(), "dms-assistant-acp-live-"));
  registry = createMcpHttpRegistry();
});

afterEach(async () => {
  await Promise.all(opened.splice(0).map((session) => session.dispose()));
  await Promise.all(teardowns.splice(0));
  disposed.length = 0;
  await registry.dispose();
  resetMockAcp();
  await rm(dir, { recursive: true, force: true });
});

describe("the cap on live ACP agent processes", () => {
  it(
    "counts the sessions of every agent together and disposes the oldest first (fails a cap kept per agent, which lets each of the agents hold the whole cap)",
    async () => {
      const providers = ACP_AGENT_NAMES.map(providerOf);
      for (let i = 0; i < ACP_MAX_LIVE_SESSIONS; i++) {
        await open(requireValue(providers[i % providers.length]), `conv-${i}`);
      }
      expect(disposed).toEqual([]);

      await open(requireValue(providers[0]), "conv-extra");
      await Promise.all(teardowns);
      expect(disposed).toEqual(["conv-0"]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "counts the sessions of two providers of one agent together, as a rebuilt provider is one (fails a cap kept per provider)",
    async () => {
      const [first, second] = [providerOf("gemini"), providerOf("gemini")];
      for (let i = 0; i < ACP_MAX_LIVE_SESSIONS; i++) {
        await open(i % 2 === 0 ? first : second, `conv-${i}`);
      }
      await open(first, "conv-extra");
      await Promise.all(teardowns);
      expect(disposed).toEqual(["conv-0"]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "disposes the oldest session that runs no turn (fails a cap that ends the running turn of another conversation)",
    async () => {
      const provider = providerOf("opencode");
      const running = await open(provider, "conv-running");
      const turn = running.runTurn(
        { text: "Create the note", attachments: [] },
        TURN_SETTINGS,
      );
      let isCrowded = false;
      for await (const _event of turn) {
        if (isCrowded) continue;
        isCrowded = true;
        for (let i = 1; i <= ACP_MAX_LIVE_SESSIONS; i++) {
          await open(provider, `conv-${i}`);
        }
      }
      expect(disposed).toEqual(["conv-1"]);
    },
    TEST_TIMEOUT_MS,
  );
});
