import { join } from "node:path";
import { INERT_DMS_DATA } from "./dms-data.js";
import type {
  AgentProvider,
  ProviderSession,
} from "../../src/agent/provider.js";
import { type AgentRunner, createAgentRunner } from "../../src/agent/runner.js";
import { DEFAULT_SETTINGS } from "../../src/constants/settings.js";
import { createMcpHttpRegistry } from "../../src/mcp/http-binding.js";
import type {
  AiMcpServerDeps,
  AiMcpServerStaticDeps,
} from "../../src/mcp/types.js";
import { createClaudeProvider } from "../../src/providers/claude/provider.js";
import { createCodexProvider } from "../../src/providers/codex/provider.js";
import { UNKNOWN_PAGE_PATH } from "../../src/constants/host-state.js";
import type {
  AppSettings,
  TurnSettings,
} from "../../src/state/settings-types.js";
import type { NativeProviderName } from "../../src/state/types.js";
import { TURN_SETTINGS } from "./turn-settings.js";

/**
 * No tool in these turns reaches MCP, so the binding is registered but never
 * dialled; the URL is deliberately dead.
 */
const UNREACHABLE_MCP_URL = "http://127.0.0.1:1/mcp";
const UNREACHABLE_HOST_ROOT = "/tmp";

/** The MCP dependencies of a host that is not there: every client answers empty. */
export function buildInertStaticMcpDeps(
  hostProjectRoot: string,
): AiMcpServerStaticDeps {
  return {
    registry: {
      getRegistry: async () => [],
      getStaleSinceMs: () => null,
      invalidate: () => {},
    },
    scanner: {
      scan: async () => ({ importersByFile: new Map() }),
    },
    dmsData: INERT_DMS_DATA,
    hostProjectRoot,
  };
}

/** Per-conversation MCP dependencies for a provider whose tools are never called. */
export function buildInertMcpDeps(conversationId: string): AiMcpServerDeps {
  return {
    ...buildInertStaticMcpDeps(UNREACHABLE_HOST_ROOT),
    conversationId,
    getCurrentPage: () => ({ path: UNKNOWN_PAGE_PATH }),
    sendToHost: () => {},
    waitForLanding: async () => null,
    requestQuestion: () =>
      Promise.reject(new Error("no question is expected in this test")),
  };
}

export interface RunnerHandle {
  runner: AgentRunner;
  dispose: () => Promise<void>;
}

export interface RunnerOptions {
  timeoutMs?: number;
  settings?: AppSettings;
  stateDir: string;
}

function buildClaude(options: RunnerOptions): AgentProvider {
  return createClaudeProvider({
    timeoutMs: options.timeoutMs,
    settings: options.settings,
  });
}

interface BuiltProvider {
  provider: AgentProvider;
  dispose: () => Promise<void>;
}

function buildCodex(options: RunnerOptions): BuiltProvider {
  const registry = createMcpHttpRegistry();
  return {
    provider: createCodexProvider({
      timeoutMs: options.timeoutMs,
      settings: options.settings,
      stateDir: options.stateDir,
      mcpHttpRegistry: registry,
      createMcpDeps: buildInertMcpDeps,
      getMcpUrl: () => UNREACHABLE_MCP_URL,
    }),
    dispose: () => registry.dispose(),
  };
}

function buildProvider(
  name: NativeProviderName,
  options: RunnerOptions,
): BuiltProvider {
  switch (name) {
    case "claude":
      return {
        provider: buildClaude(options),
        dispose: () => Promise.resolve(),
      };
    case "codex":
      return buildCodex(options);
  }
}

export interface CodexSessionHandle {
  session: ProviderSession;
  dispose: () => Promise<void>;
}

/** One Codex session on a throwaway MCP registry, for tests that inspect the provider's wire trace. */
export async function openCodexSession(options: {
  conversationId: string;
  hostProjectRoot: string;
  settings?: TurnSettings;
}): Promise<CodexSessionHandle> {
  const settings = options.settings ?? TURN_SETTINGS;
  const built = buildCodex({
    settings,
    stateDir: join(options.hostProjectRoot, ".state"),
  });
  const session = await built.provider.createSession({
    conversationId: options.conversationId,
    hostProjectRoot: options.hostProjectRoot,
    getCurrentPage: () => ({ path: UNKNOWN_PAGE_PATH }),
    settings,
    onDisposed: () => {},
  });
  return {
    session,
    dispose: async () => {
      await session.dispose();
      await built.dispose();
    },
  };
}

/** One runner on the named provider, with its mock already selected by the caller. */
export function buildRunner(
  name: NativeProviderName,
  options: RunnerOptions,
): RunnerHandle {
  const built = buildProvider(name, options);
  const runner = createAgentRunner(built.provider, {
    settings: options.settings ?? DEFAULT_SETTINGS,
  });
  return {
    runner,
    dispose: async () => {
      await runner.dispose();
      await built.dispose();
    },
  };
}
