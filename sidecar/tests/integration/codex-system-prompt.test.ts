import { mkdtemp, rm, writeFile } from "node:fs/promises";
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
import { buildInertMcpDeps } from "../helpers/provider-runner.js";
import {
  CODEX_FIXTURE,
  codexTurns,
  readCodexTrace,
  traceCodexInto,
} from "../helpers/provider-fixtures.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";

const TEST_TIMEOUT_MS = 30_000;
const CONVERSATION = "conv-system-prompt";
const SIMPLE_DUMP = "recette-1-simple-message.jsonl";
const TURN_START = "turn/start";
const TURNS = 3;
const ASSISTANT_SENTENCE = "development assistant for an Antelope project";

function projectNamed(name: string): string {
  return JSON.stringify({ name, version: "1.0.0" });
}

describe("codex system prompt", () => {
  let dir: string;
  let registry: McpHttpRegistry | undefined;
  let session: ProviderSession | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "dms-assistant-system-prompt-"));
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

  async function runTurn(text: string): Promise<void> {
    if (session === undefined) throw new Error("no session");
    for await (const _event of session.runTurn(
      { text, attachments: [] },
      TURN_SETTINGS,
    )) {
    }
  }

  it(
    "sends the DMS system prompt with the first turn, nothing on the next, and the new prompt once the project changed (fails a provider that never sends it, one that resends it every turn, or one that keeps the first prompt after the project's name changed)",
    async () => {
      const trace = join(dir, "trace.jsonl");
      traceCodexInto(trace);
      process.env.MOCK_CODEX_SCRIPT = codexTurns(
        ...Array<string>(TURNS).fill(SIMPLE_DUMP),
      );
      await writeFile(join(dir, "package.json"), projectNamed("first-shop"));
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

      await runTurn("one");
      await runTurn("two");
      await writeFile(join(dir, "package.json"), projectNamed("second-shop"));
      await runTurn("three");

      const [first, second, third] = readCodexTrace(trace)
        .filter((entry) => entry.method === TURN_START)
        .map((entry) => entry.params?.additionalContext);
      const [firstEntry] = Object.values(first ?? {});
      expect(Object.keys(first ?? {})).toHaveLength(1);
      expect(firstEntry?.kind).toBe("application");
      expect(firstEntry?.value).toContain("first-shop");
      expect(firstEntry?.value).toContain(ASSISTANT_SENTENCE);
      expect(second).toBeUndefined();
      const [thirdEntry] = Object.values(third ?? {});
      expect(thirdEntry?.value).toContain("second-shop");
      expect(thirdEntry?.value).not.toContain("first-shop");
    },
    TEST_TIMEOUT_MS,
  );
});
