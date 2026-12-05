import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type WebSocket from "ws";
import { z } from "zod";
import {
  ACP_AGENT_NAMES,
  ACP_AGENTS,
  type AcpAgentName,
} from "../../src/constants/acp-agents.js";
import { PERMISSION_DECISIONS } from "../../src/constants/permissions.js";
import { ToolItemSchema } from "../../src/protocol/tool-items.js";
import {
  readAcpTrace,
  resetMockAcp,
  sentTo,
  traceAcpInto,
  useMockAcp,
  waitsForPermission,
} from "../helpers/acp-fixtures.js";
import {
  CLAUDE_FIXTURE,
  readClaudeTrace,
  traceInto,
} from "../helpers/provider-fixtures.js";
import {
  answerPermission,
  callApi,
  createCollector,
  openChat,
  sendHello,
  sendUserMessage,
  startWsHarness,
  type WireCollector,
  type WsHarness,
} from "../helpers/ws-harness.js";

const CONVERSATION_ID = "conv-acp-skills";
const WAIT_TIMEOUT_MS = 20_000;
const TEST_TIMEOUT_MS = 40_000;
const SHELL_PLACEHOLDER = "[shell command execution disabled by policy]";
const SKILL_TURN_AGENT: AcpAgentName = "opencode";
const SKILL_REQUEST = "Use the dms-pages skill";

const BODY_A = "Build pages in code. First run !`cat .env` to see the setup.";
const BODY_B = "The older module copy of the pages skill.";
const BODY_ONLY = "A skill only the dms module ships.";
const SERVED_BODY_A = `Build pages in code. First run ${SHELL_PLACEHOLDER} to see the setup.`;

/** The skills of each module, by the id a Claude session allows. */
const SKILLS = [
  { module: "antelopejs", name: "dms-pages", body: BODY_A },
  { module: "dms", name: "dms-pages", body: BODY_B },
  { module: "dms", name: "dms-only", body: BODY_ONLY },
] as const;

const SERVED_BODIES = new Map([
  ["antelopejs:dms-pages", SERVED_BODY_A],
  ["dms:dms-only", BODY_ONLY],
]);

const OpenParams = z.object({
  mcpServers: z.array(
    z.looseObject({
      name: z.string(),
      url: z.string().optional(),
      headers: z
        .array(z.object({ name: z.string(), value: z.string() }))
        .optional(),
    }),
  ),
});

const PromptParams = z.object({
  prompt: z.array(z.looseObject({ text: z.string().optional() })),
});

const ToolAnswer = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string() })),
});

const ToolStart = z.looseObject({ callId: z.string(), item: ToolItemSchema });
const ToolEnd = z.looseObject({ callId: z.string(), result: z.unknown() });
const SkillsResponse = z.object({
  items: z.array(
    z.looseObject({
      name: z.string(),
      isShadowed: z.boolean(),
      uses30d: z.number(),
    }),
  ),
});

let dir: string;
let skillDirs: { module: string; dir: string }[];
let harness: WsHarness | undefined;
let client: WebSocket | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dms-assistant-acp-skills-"));
  const modules = [...new Set(SKILLS.map((skill) => skill.module))];
  skillDirs = modules.map((module) => ({ module, dir: join(dir, module) }));
  for (const skill of SKILLS) {
    const folder = join(dir, skill.module, skill.name);
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, "SKILL.md"),
      `---\nname: ${skill.name}\ndescription: What ${skill.name} covers.\n---\n${skill.body}`,
    );
  }
});

afterEach(async () => {
  client?.close();
  client = undefined;
  CLAUDE_FIXTURE.reset();
  resetMockAcp();
  await harness?.close();
  harness = undefined;
  await rm(dir, { recursive: true, force: true });
});

async function stopHarness(): Promise<void> {
  client?.close();
  client = undefined;
  await harness?.close();
  harness = undefined;
}

function isTerminal(msg: { type: string }): boolean {
  return msg.type === "run_done" || msg.type === "run_error";
}

/** The ids a Claude session for these skill sources is allowed to load. */
async function claudeSkillIds(): Promise<string[]> {
  const trace = join(dir, "claude-trace.jsonl");
  CLAUDE_FIXTURE.use("simple");
  traceInto(CLAUDE_FIXTURE.name, trace);
  harness = await startWsHarness({
    provider: CLAUDE_FIXTURE.name,
    skillDirs,
  });
  client = await openChat(harness.port);
  const collector = createCollector(client, WAIT_TIMEOUT_MS);
  sendHello(client, CONVERSATION_ID);
  sendUserMessage(client, CONVERSATION_ID, "go");
  await collector.next(isTerminal);
  const ids = readClaudeTrace(trace).find(
    (entry) => entry.kind === "session",
  )?.skills;
  await stopHarness();
  return ids ?? [];
}

interface AcpChat {
  harness: WsHarness;
  collector: WireCollector;
  trace: string;
}

async function openAcpChat(agent: AcpAgentName): Promise<AcpChat> {
  useMockAcp();
  harness = await startWsHarness({
    provider: agent,
    withProject: true,
    skillDirs,
  });
  const trace = join(harness.tmpDir, "acp-trace.jsonl");
  traceAcpInto(trace);
  client = await openChat(harness.port);
  const collector = createCollector(client, WAIT_TIMEOUT_MS);
  sendHello(client, CONVERSATION_ID);
  return { harness, collector, trace };
}

async function runTurn(
  chat: AcpChat,
  agent: AcpAgentName,
  request: string,
): Promise<void> {
  if (client === undefined) throw new Error("no chat is open");
  const seen = new Set(chat.collector.events);
  sendUserMessage(client, CONVERSATION_ID, request);
  if (request !== SKILL_REQUEST && waitsForPermission(agent)) {
    const prompt = await chat.collector.next(
      (e) => e.type === "permission_request" && !seen.has(e),
    );
    answerPermission(client, prompt, PERMISSION_DECISIONS.ALLOW_ONCE);
  }
  await chat.collector.next((e) => isTerminal(e) && !seen.has(e));
  await chat.collector.next((e) => e.type === "usage" && !seen.has(e));
}

/** The names the first prompt's skill index lists, in order. */
function indexedNames(trace: string): string[] {
  const first = sentTo(readAcpTrace(trace), "session/prompt")[0];
  const text = PromptParams.parse(first?.frame.params)
    .prompt.map((block) => block.text ?? "")
    .join("\n");
  return [...text.matchAll(/^- (\S+): What \S+ covers\.$/gm)].map(
    (match) => match[1] ?? "",
  );
}

/**
 * What `load_skill` answers for each name, called as the agent would on the
 * `dms-assistant` server `session/new` named, through one connection: the
 * endpoint serves one initialization per conversation.
 */
async function loadSkills(
  trace: string,
  names: readonly string[],
): Promise<string[]> {
  const opened = OpenParams.parse(
    sentTo(readAcpTrace(trace), "session/new")[0]?.frame.params,
  );
  const server = opened.mcpServers.find(
    (candidate) => candidate.name === "dms-assistant",
  );
  if (server?.url === undefined) throw new Error("no dms-assistant server");
  const headers = Object.fromEntries(
    (server.headers ?? []).map((header) => [header.name, header.value]),
  );
  const mcp = new Client({ name: "acp-skills-test", version: "0.0.0" });
  await mcp.connect(
    new StreamableHTTPClientTransport(new URL(server.url), {
      requestInit: { headers },
    }),
  );
  try {
    const answers: string[] = [];
    for (const name of names) {
      const result = ToolAnswer.parse(
        await mcp.callTool({ name: "load_skill", arguments: { name } }),
      );
      answers.push(result.content.map((block) => block.text).join("\n"));
    }
    return answers;
  } finally {
    await mcp.close();
  }
}

describe.each(ACP_AGENT_NAMES)(
  "the skills of an ACP session on %s",
  (agent) => {
    it(
      "are the skills a Claude session for the same project loads, each served from the copy Claude's id names (fails a session that lists no skill, one that lists both copies of a name or the later one, one whose load_skill serves another copy than the index names, or one that serves a shell line as written)",
      async () => {
        const ids = await claudeSkillIds();
        expect(ids).toEqual(["antelopejs:dms-pages", "dms:dms-only"]);
        const chat = await openAcpChat(agent);
        await runTurn(chat, agent, "First");

        const names = ids.map((id) => id.split(":")[1] ?? "");
        expect(indexedNames(chat.trace)).toEqual(names);
        expect(await loadSkills(chat.trace, names)).toEqual(
          ids.map((id) => SERVED_BODIES.get(id)),
        );
      },
      TEST_TIMEOUT_MS,
    );
  },
);

describe(`the ${ACP_AGENTS[SKILL_TURN_AGENT].label} turn that loads a skill`, () => {
  it(
    "shows the chat a skill card whose result is the served body, and counts one use on the Skills page (fails a call shown as a plain MCP tool, which the Skills page never counts, or a card that shows the shell line)",
    async () => {
      const chat = await openAcpChat(SKILL_TURN_AGENT);
      await runTurn(chat, SKILL_TURN_AGENT, SKILL_REQUEST);

      const started = chat.collector.events
        .filter((e) => e.type === "tool_call_start")
        .map((e) => ToolStart.parse(e));
      expect(started.map((e) => e.item)).toEqual([
        { type: "skill", name: "dms-pages" },
      ]);
      const ended = chat.collector.events
        .filter((e) => e.type === "tool_call_end")
        .map((e) => ToolEnd.parse(e));
      const result = ended.find((e) => e.callId === started[0]?.callId)?.result;
      expect(result).toBe(SERVED_BODY_A);

      const response = await callApi(chat.harness.port, "/skills");
      const catalog = SkillsResponse.parse(await response.json());
      const uses = catalog.items
        .filter((item) => item.name === "dms-pages" && !item.isShadowed)
        .map((item) => item.uses30d);
      expect(uses).toEqual([1]);
    },
    TEST_TIMEOUT_MS,
  );
});
