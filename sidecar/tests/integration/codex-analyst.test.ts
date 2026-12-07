import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ProviderSession } from "../../src/agent/provider.js";
import type { RunnerEvent } from "../../src/agent/runner-events.js";
import { UNKNOWN_PAGE_PATH } from "../../src/constants/host-state.js";
import {
  createMcpHttpRegistry,
  type McpHttpRegistry,
} from "../../src/mcp/http-binding.js";
import { ANALYST_SYSTEM_PROMPT } from "../../src/prompts/analyst.js";
import { codexHomeFor } from "../../src/providers/codex/home.js";
import { createCodexProvider } from "../../src/providers/codex/provider.js";
import { createHttpServer } from "../../src/server/http.js";
import type { AssistantMode } from "../../src/state/assistant-mode.js";
import type { TurnSettings } from "../../src/state/settings-types.js";
import {
  readCodexConfig,
  readConfiguredCatalog,
} from "../helpers/codex-home.js";
import {
  CODEX_FIXTURE,
  codexTurns,
  readCodexTrace,
  traceCodexInto,
} from "../helpers/provider-fixtures.js";
import { CODEX_READ_ONLY_PROFILE } from "../../src/providers/codex/permission-profiles.js";
import { createDataToolMirror } from "../../src/mcp/tools/data-mirror.js";
import { buildInertMcpDeps } from "../helpers/provider-runner.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";

const CONVERSATION = "conv-codex-analyst";
const TEST_TIMEOUT_MS = 30_000;
const COMMAND_TURN = "q1b-readonly-command-no-write.jsonl";
const SIMPLE_TURN = "recette-1-simple-message.jsonl";
const ACCEPT_EDITS: TurnSettings = { ...TURN_SETTINGS, mode: "acceptEdits" };
const PLAN: TurnSettings = { ...TURN_SETTINGS, mode: "plan" };

interface Harness {
  dir: string;
  stateDir: string;
  trace: string;
  server: Server;
  registry: McpHttpRegistry;
  mcpUrl: string;
  tokens: Map<string, string>;
}

let harness: Harness | undefined;
const sessions: ProviderSession[] = [];

/** The real registry, remembering each conversation's bearer token. */
function recordTokens(
  registry: McpHttpRegistry,
  tokens: Map<string, string>,
): McpHttpRegistry {
  return {
    ...registry,
    register: async (deps, definitions, servesDataTools) => {
      const token = await registry.register(deps, definitions, servesDataTools);
      tokens.set(deps.conversationId, token);
      return token;
    },
  };
}

async function startHarness(): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), "dms-assistant-codex-analyst-"));
  const registry = createMcpHttpRegistry();
  const { server, port } = await createHttpServer({
    clientToken: "integration-test-credential",
    port: 0,
    hostProjectRoot: dir,
    mcpHttpRegistry: registry,
  });
  const trace = join(dir, "trace.jsonl");
  traceCodexInto(trace);
  return {
    dir,
    stateDir: join(dir, ".state"),
    trace,
    server,
    registry,
    mcpUrl: `http://127.0.0.1:${port}/mcp`,
    tokens: new Map(),
  };
}

const DMS_LISTED_TOOLS = createDataToolMirror({
  client: {
    forget: () => undefined,
    listTools: async () => [
      {
        name: "data_list_pages",
        description: "Lists the pages.",
        inputSchema: { type: "object", properties: {} },
        readOnly: true,
      },
      {
        name: "execute_action",
        description: "Runs a proposal.",
        inputSchema: { type: "object", properties: {} },
        readOnly: false,
      },
    ],
    callTool: async () => ({
      model: { content: [], isError: true },
      user: [],
    }),
  },
  conversationId: CONVERSATION,
  currentAsker: () => ({ userId: "ada", tenantId: "t", memberToken: "dmsm" }),
  answerElicitation: async () => ({ action: "decline" }),
});

const disposals: Array<Promise<void>> = [];

async function openSession(
  profile: AssistantMode,
  settings: TurnSettings = TURN_SETTINGS,
): Promise<ProviderSession> {
  if (harness === undefined) throw new Error("no harness");
  const { mcpUrl } = harness;
  const provider = createCodexProvider({
    settings,
    profile,
    skillDirs: [{ module: "dms-builder", dir: join(harness.dir, "skills") }],
    stateDir: harness.stateDir,
    mcpHttpRegistry: recordTokens(harness.registry, harness.tokens),
    createMcpDeps: (conversationId) => ({
      ...buildInertMcpDeps(conversationId),
      dataTools: DMS_LISTED_TOOLS,
    }),
    getMcpUrl: () => mcpUrl,
  });
  const session = await provider.createSession({
    conversationId: CONVERSATION,
    hostProjectRoot: harness.dir,
    getCurrentPage: () => ({ path: UNKNOWN_PAGE_PATH }),
    settings,
    onDisposed: (disposal) => disposals.push(disposal),
  });
  sessions.push(session);
  return session;
}

async function runTurn(
  session: ProviderSession,
  settings: TurnSettings = TURN_SETTINGS,
): Promise<RunnerEvent[]> {
  const events: RunnerEvent[] = [];
  for await (const event of session.runTurn(
    { text: "How many orders?", attachments: [] },
    settings,
  )) {
    events.push(event);
  }
  return events;
}

function requestsOf(method: string) {
  if (harness === undefined) return [];
  return readCodexTrace(harness.trace).filter(
    (entry) => entry.kind === "request" && entry.method === method,
  );
}

async function listMcpTools(): Promise<string[]> {
  const token = harness?.tokens.get(CONVERSATION);
  if (harness === undefined || token === undefined) return [];
  const client = new Client({ name: "codex-analyst-test", version: "0.0.1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(harness.mcpUrl), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  try {
    const { tools } = await client.listTools();
    return tools.map((tool) => tool.name).sort();
  } finally {
    await client.close();
  }
}

beforeEach(async () => {
  CODEX_FIXTURE.use("simple");
  harness = await startHarness();
});

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.dispose()));
  disposals.length = 0;
  if (harness !== undefined) {
    const { server, registry, dir } = harness;
    await registry.dispose();
    await new Promise<void>((done) => server.close(() => done()));
    await rm(dir, { recursive: true, force: true });
  }
  harness = undefined;
  CODEX_FIXTURE.reset();
});

describe("an Analyst conversation on Codex", () => {
  it(
    "switches off web search and every tool feature, and reads models from a catalog that forces none on",
    async () => {
      await openSession("analyst");
      const config = await readCodexConfig(
        harness?.stateDir ?? "",
        CONVERSATION,
      );
      expect(config).toContain('web_search = "disabled"');
      expect(config).toMatch(/\[features\][^[]*shell_tool = false/);
      expect(config).toMatch(/\[features\][^[]*multi_agent_v2 = false/);
      expect(config).toMatch(/\[features\][^[]*code_mode_host = false/);
      expect(config.indexOf("model_catalog_json")).toBeLessThan(
        config.indexOf("["),
      );
      const [model] = await readConfiguredCatalog(config);
      expect(model).toEqual({
        slug: "mock-model",
        display_name: "Mock model",
        experimental_supported_tools: [],
        supports_search_tool: false,
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "leaves a Builder conversation's tools as Codex has them",
    async () => {
      await openSession("builder");
      const config = await readCodexConfig(
        harness?.stateDir ?? "",
        CONVERSATION,
      );
      expect(config).not.toContain("web_search");
      expect(config).not.toContain("[features]");
      expect(config).not.toContain("model_catalog_json");
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "starts the thread on the Analyst prompt and keeps every turn read-only whatever the chat mode",
    async () => {
      const session = await openSession("analyst", ACCEPT_EDITS);
      await runTurn(session, ACCEPT_EDITS);
      const [threadStart] = requestsOf("thread/start");
      expect(threadStart?.params).toMatchObject({
        baseInstructions: ANALYST_SYSTEM_PROMPT,
        permissions: CODEX_READ_ONLY_PROFILE,
        approvalPolicy: "on-request",
      });
      expect(threadStart?.params).not.toHaveProperty("developerInstructions");
      const [turnStart] = requestsOf("turn/start");
      expect(turnStart?.params).toMatchObject({
        permissions: CODEX_READ_ONLY_PROFILE,
        approvalPolicy: "on-request",
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "runs an Analyst turn in Codex's default mode with neither the DMS prompt nor the project's instructions (fails an Analyst turn sent in plan mode, one that carries the Builder's system prompt, or a home that copies the project's AGENTS.md)",
    async () => {
      if (harness === undefined) throw new Error("no harness");
      await writeFile(join(harness.dir, "AGENTS.md"), "Project rules\n");
      const session = await openSession("analyst", PLAN);
      await runTurn(session, PLAN);
      const [turnStart] = requestsOf("turn/start");
      expect(turnStart?.params).toMatchObject({
        collaborationMode: { mode: "default" },
      });
      expect(turnStart?.params).not.toHaveProperty("additionalContext");
      expect(
        existsSync(
          join(codexHomeFor(harness.stateDir, CONVERSATION), "AGENTS.md"),
        ),
      ).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "loads none of the module skills and disables every skill Codex lists",
    async () => {
      await openSession("analyst");
      expect(requestsOf("skills/extraRoots/set")).toEqual([]);
      expect(
        requestsOf("skills/config/write").map((entry) => entry.params),
      ).toEqual([expect.objectContaining({ enabled: false })]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "serves only ask_user and the tools the DMS lists on its MCP endpoint, and declares no DMS MCP",
    async () => {
      await DMS_LISTED_TOOLS.refresh();
      await openSession("analyst");
      expect(await listMcpTools()).toEqual([
        "ask_user",
        "data_list_pages",
        "execute_action",
      ]);
    },
    TEST_TIMEOUT_MS,
  );
});

describe("the Analyst guard on Codex", () => {
  it(
    "fails an Analyst turn in which Codex runs a shell command, and drops the session so no later turn sees its output",
    async () => {
      process.env.MOCK_CODEX_SCRIPT = codexTurns(COMMAND_TURN);
      const session = await openSession("analyst");
      const events = await runTurn(session);
      const errors = events.flatMap((event) =>
        event.type === "error" ? [event.message] : [],
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("commandExecution");
      expect(events.some((event) => event.type === "tool_use")).toBe(false);
      expect(disposals).toHaveLength(1);
      await disposals[0];
      process.env.MOCK_CODEX_SCRIPT = codexTurns(SIMPLE_TURN);
      const next = await openSession("analyst");
      expect(requestsOf("thread/start")).toHaveLength(2);
      const after = await runTurn(next);
      expect(after.some((event) => event.type === "error")).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "lets the same command through on a Builder turn",
    async () => {
      process.env.MOCK_CODEX_SCRIPT = codexTurns(COMMAND_TURN);
      const session = await openSession("builder");
      const events = await runTurn(session);
      expect(events.some((event) => event.type === "error")).toBe(false);
      expect(
        events.some(
          (event) => event.type === "tool_use" && event.item.type === "command",
        ),
      ).toBe(true);
      expect(requestsOf("turn/interrupt")).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
