import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ProviderSession } from "../../src/agent/provider.js";
import { UNKNOWN_PAGE_PATH } from "../../src/constants/host-state.js";
import {
  createMcpHttpRegistry,
  type McpHttpRegistry,
} from "../../src/mcp/http-binding.js";
import { createCodexProvider } from "../../src/providers/codex/provider.js";
import type { TurnSettings } from "../../src/state/settings-types.js";
import { buildInertMcpDeps } from "../helpers/provider-runner.js";
import {
  CODEX_FIXTURE,
  codexTurns,
  readCodexTrace,
  traceCodexInto,
} from "../helpers/provider-fixtures.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";

const TEST_TIMEOUT_MS = 30_000;
const CONVERSATION = "conv-collaboration-mode";
const SIMPLE_DUMP = "recette-1-simple-message.jsonl";
const DUMP_STARTING_MODEL = "gpt-5.2";

interface Case {
  name: string;
  settings: Partial<TurnSettings>;
  expected: { mode: string; model: string; effort: string | null };
}

const CASES: Case[] = [
  {
    name: "Plan mode on the thread's own model, a model the mock catalog does not list",
    settings: { mode: "plan" },
    expected: { mode: "plan", model: DUMP_STARTING_MODEL, effort: null },
  },
  {
    name: "Ask first on a chosen model and an effort it accepts",
    settings: {
      mode: "normal",
      codexModel: "mock-large",
      codexEffort: "high",
    },
    expected: { mode: "default", model: "mock-large", effort: "high" },
  },
  {
    name: "Accept edits on an effort the chosen model does not accept",
    settings: {
      mode: "acceptEdits",
      codexModel: "mock-large",
      codexEffort: "low",
    },
    expected: { mode: "default", model: "mock-large", effort: "medium" },
  },
  {
    name: "Auto on a chosen model and no effort",
    settings: { mode: "auto", codexModel: "mock-small", codexEffort: null },
    expected: { mode: "default", model: "mock-small", effort: "low" },
  },
];

describe("codex collaboration mode", () => {
  let dir: string;
  let registry: McpHttpRegistry | undefined;
  let session: ProviderSession | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "dms-assistant-collaboration-"));
    CODEX_FIXTURE.use("simple");
  });

  afterEach(async () => {
    await session?.dispose();
    session = undefined;
    await registry?.dispose();
    registry = undefined;
    CODEX_FIXTURE.reset();
    await rm(dir, { recursive: true, force: true });
  });

  async function runTurn(overrides: Partial<TurnSettings>): Promise<void> {
    if (session === undefined) throw new Error("no session");
    const settings = { ...TURN_SETTINGS, ...overrides };
    for await (const _event of session.runTurn(
      { text: "go", attachments: [] },
      settings,
    )) {
    }
  }

  it(
    "sends a collaboration mode with the resolved model and effort on every turn, and no model or effort of its own (fails a provider that sends Plan only once, one that drops the chosen model, one that sends an effort the model does not accept, or one that still sets the top-level effort Codex ignores)",
    async () => {
      const trace = join(dir, "trace.jsonl");
      traceCodexInto(trace);
      process.env.MOCK_CODEX_SCRIPT = codexTurns(
        ...Array<string>(CASES.length).fill(SIMPLE_DUMP),
      );
      registry = createMcpHttpRegistry();
      const provider = createCodexProvider({
        settings: TURN_SETTINGS,
        stateDir: join(dir, ".state"),
        mcpHttpRegistry: registry,
        createMcpDeps: buildInertMcpDeps,
        getMcpUrl: () => "http://127.0.0.1:1/mcp",
      });
      session = await provider.createSession({
        conversationId: CONVERSATION,
        hostProjectRoot: dir,
        getCurrentPage: () => ({ path: UNKNOWN_PAGE_PATH }),
        settings: TURN_SETTINGS,
        onDisposed: () => {},
      });
      for (const { settings } of CASES) await runTurn(settings);

      const turns = readCodexTrace(trace)
        .filter((entry) => entry.method === "turn/start")
        .map((entry) => entry.params);
      expect(
        turns.map((turn) => ({
          mode: turn?.collaborationMode?.mode,
          model: turn?.collaborationMode?.settings.model,
          effort: turn?.collaborationMode?.settings.reasoning_effort,
        })),
      ).toEqual(CASES.map(({ expected }) => expected));
      expect(
        turns.map((turn) => [
          turn?.collaborationMode?.settings.developer_instructions,
          turn?.model,
          turn?.effort,
        ]),
      ).toEqual(CASES.map(() => [null, undefined, undefined]));
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "reads the model catalog from its own app-server before the thread starts (fails a session that never asks for the catalog, so every effort resolves to Codex's default)",
    async () => {
      const trace = join(dir, "trace.jsonl");
      traceCodexInto(trace);
      process.env.MOCK_CODEX_SCRIPT = codexTurns(SIMPLE_DUMP);
      registry = createMcpHttpRegistry();
      const provider = createCodexProvider({
        settings: TURN_SETTINGS,
        stateDir: join(dir, ".state"),
        mcpHttpRegistry: registry,
        createMcpDeps: buildInertMcpDeps,
        getMcpUrl: () => "http://127.0.0.1:1/mcp",
      });
      session = await provider.createSession({
        conversationId: CONVERSATION,
        hostProjectRoot: dir,
        getCurrentPage: () => ({ path: UNKNOWN_PAGE_PATH }),
        settings: TURN_SETTINGS,
        onDisposed: () => {},
      });
      const methods = readCodexTrace(trace).map((entry) => entry.method);
      expect(methods.filter((method) => method === "model/list")).toEqual([
        "model/list",
      ]);
      expect(methods.indexOf("model/list")).toBeLessThan(
        methods.indexOf("thread/start"),
      );
    },
    TEST_TIMEOUT_MS,
  );
});
