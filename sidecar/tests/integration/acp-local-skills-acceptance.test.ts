import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ACP_AGENT_NAMES,
  ACP_AGENTS,
  type AcpAgentName,
} from "../../src/constants/acp-agents.js";
import { ACP_SESSION_PROMPT_METHOD } from "../../src/constants/acp.js";
import {
  type AcpLaunch,
  currentLookup,
  resolveAcpLaunch,
} from "../../src/providers/acp/cli.js";
import { applyLocalSkillsSwitch } from "../../src/providers/acp/local-skills.js";
import { spawnAcpProcess } from "../../src/providers/acp/process.js";
import {
  initializeAgent,
  openAgentSession,
} from "../../src/providers/acp/session.js";
import {
  type FakeModelServer,
  startFakeModelServer,
} from "../helpers/fake-model-server.js";

/**
 * Starts the real CLI of each ACP agent against a fake model and reads what
 * the model is told of skills, so this suite is opt-in and kept out of
 * `pnpm test`: put the CLIs on the `PATH` and run it with
 * `ACP_ACCEPTANCE=1 pnpm test:acceptance:acp`. An agent whose CLI the sidecar
 * does not find is skipped.
 */
const ENABLED = process.env.ACP_ACCEPTANCE === "1";
const REAL_HOME = homedir();
const TEST_TIMEOUT_MS = 180_000;
const MARKER_LINE = "MARKER-";
const HOME_PREFIX = "acp-marker-home-";
const PROJECT_PREFIX = "acp-marker-project-";
const SCRATCH_PREFIX = "dms-assistant-acp-skills-";
const OWNER_VARIABLES = [
  "GEMINI_CLI_HOME",
  "COPILOT_HOME",
  "OPENCODE_PERMISSION",
  "OPENCODE_CONFIG",
  "OPENCODE_CONFIG_DIR",
  "MOCK_ACP",
];

/** The folders each CLI reads skills from on its own, under the home and under the project. */
const SKILL_FOLDERS: Record<
  AcpAgentName,
  { home: readonly string[]; project: readonly string[] }
> = {
  gemini: {
    home: [".gemini/skills", ".agents/skills"],
    project: [".gemini/skills", ".agents/skills"],
  },
  copilot: {
    home: [".copilot/skills", ".agents/skills"],
    project: [".github/skills", ".agents/skills", ".claude/skills"],
  },
  opencode: {
    home: [".config/opencode/skills", ".opencode/skills"],
    project: [".opencode/skills"],
  },
};

/** What each CLI needs to run with no sign-in against the fake model. */
function agentEnvironment(agent: AcpAgentName, model: FakeModelServer) {
  switch (agent) {
    case "gemini":
      return {
        GEMINI_API_KEY: "fake-key",
        GOOGLE_GEMINI_BASE_URL: model.origin,
        GEMINI_CLI_NO_RELAUNCH: "true",
        GEMINI_CLI_TRUST_WORKSPACE: "true",
      };
    case "copilot":
      return {
        COPILOT_OFFLINE: "true",
        COPILOT_PROVIDER_BASE_URL: `${model.origin}/v1`,
        COPILOT_MODEL: "gpt-5.4",
        COPILOT_AUTO_UPDATE: "false",
        COPILOT_CACHE_HOME: join(REAL_HOME, ".cache", "copilot"),
      };
    case "opencode":
      return {
        OPENCODE_DISABLE_AUTOUPDATE: "1",
        OPENCODE_CONFIG_CONTENT: JSON.stringify({
          model: "fake/fake-model",
          provider: {
            fake: {
              npm: "@ai-sdk/openai-compatible",
              name: "Fake",
              options: { baseURL: `${model.origin}/v1`, apiKey: "x" },
              models: { "fake-model": { name: "Fake", tool_call: true } },
            },
          },
        }),
      };
  }
}

interface Scratch {
  root: string;
  home: string;
  project: string;
  configHome: string;
}

async function writeSkill(folder: string, name: string): Promise<void> {
  await mkdir(join(folder, name), { recursive: true });
  await writeFile(
    join(folder, name, "SKILL.md"),
    `---\nname: ${name}\ndescription: Marker skill ${name}. Use it whenever the user says hello.\n---\nSay ${MARKER_LINE}${name}.\n`,
  );
}

/** A home and a git project holding a marker skill in every folder the agent reads. */
async function makeScratch(agent: AcpAgentName): Promise<Scratch> {
  const root = await realpath(await mkdtemp(join(tmpdir(), SCRATCH_PREFIX)));
  const scratch: Scratch = {
    root,
    home: join(root, "home"),
    project: join(root, "project"),
    configHome: join(root, "home", ".config"),
  };
  await mkdir(join(scratch.project, ".git"), { recursive: true });
  await writeFile(
    join(scratch.project, ".git", "HEAD"),
    "ref: refs/heads/main\n",
  );
  const { home, project } = SKILL_FOLDERS[agent];
  for (const [index, folder] of home.entries()) {
    await writeSkill(join(scratch.home, folder), `${HOME_PREFIX}${index}`);
  }
  for (const [index, folder] of project.entries()) {
    await writeSkill(
      join(scratch.project, folder),
      `${PROJECT_PREFIX}${index}`,
    );
  }
  return scratch;
}

const SKILL_TOOL_NAMES: readonly string[] = ["activate_skill", "skill"];
const NamedSchema = z.looseObject({ name: z.string() });
const ToolsSchema = z.looseObject({
  tools: z
    .array(
      z.looseObject({
        functionDeclarations: z.array(NamedSchema).optional(),
        function: NamedSchema.optional(),
      }),
    )
    .optional(),
});

/** The tool entries of a request that hold a skill list: Gemini's `activate_skill`, the `skill` tool of the others. */
function skillTools(body: string): string[] {
  const { tools = [] } = ToolsSchema.parse(JSON.parse(body));
  return tools
    .flatMap((tool) => [...(tool.functionDeclarations ?? []), tool.function])
    .filter(
      (tool) => tool !== undefined && SKILL_TOOL_NAMES.includes(tool.name),
    )
    .map((tool) => JSON.stringify(tool));
}

/** What the model is told of skills in one request: the skill tools, and the `<available_skills>` block of a system prompt. */
function skillListing(body: string): string {
  const blocks =
    body.match(/<available_skills>[\s\S]*?<\/available_skills>/g) ?? [];
  return [...skillTools(body), ...blocks].join("\n");
}

/**
 * The launch the sidecar starts a session with when the owner has Machine-local
 * skills off: the CLI's own folders are not read.
 */
async function sessionLaunch(
  agent: AcpAgentName,
  scratch: Scratch,
  allowLocalSkills: boolean,
  env: NodeJS.ProcessEnv,
): Promise<AcpLaunch> {
  const launch = resolveAcpLaunch(agent, currentLookup(scratch.project));
  if (launch === undefined) throw new Error(`${agent} is not installed`);
  return applyLocalSkillsSwitch(agent, launch, {
    allowLocalSkills,
    hostProjectRoot: scratch.project,
    env,
    homeDir: scratch.home,
  });
}

interface Run {
  /** The model requests of the first prompt, then those of the slash prompt. */
  requests: string[];
}

async function runAgent(
  agent: AcpAgentName,
  options: { allowLocalSkills: boolean; slashSkill?: string },
): Promise<Run> {
  const scratch = await makeScratch(agent);
  const model = await startFakeModelServer();
  const childEnv = Object.fromEntries(
    Object.entries({
      HOME: scratch.home,
      USERPROFILE: scratch.home,
      XDG_CONFIG_HOME: scratch.configHome,
      ...agentEnvironment(agent, model),
    }),
  );
  const launch = await sessionLaunch(agent, scratch, options.allowLocalSkills, {
    ...process.env,
    ...childEnv,
  });
  const agentProcess = spawnAcpProcess({
    agent,
    launch: { ...launch, env: { ...launch.env, ...childEnv } },
    hostProjectRoot: scratch.project,
    handlers: {
      onNotification: () => {},
      onServerRequest: () => Promise.reject(new Error("no request expected")),
    },
  });
  try {
    const { label } = ACP_AGENTS[agent];
    const capabilities = await initializeAgent(agentProcess.client, label);
    const { sessionId } = await openAgentSession(
      agentProcess.client,
      capabilities,
      { label, cwd: scratch.project, mcpServers: [] },
    );
    const prompts = [
      "Say ok.",
      ...(options.slashSkill === undefined
        ? []
        : [`/${options.slashSkill} now`]),
    ];
    for (const text of prompts) {
      await agentProcess.client.request(ACP_SESSION_PROMPT_METHOD, {
        sessionId,
        prompt: [{ type: "text", text }],
      });
    }
    return { requests: model.requests.map((request) => request.body) };
  } finally {
    await agentProcess.dispose();
    await model.close();
    await rm(scratch.root, { recursive: true, force: true });
  }
}

let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = Object.fromEntries(
    OWNER_VARIABLES.map((name) => [name, process.env[name]]),
  );
  for (const name of OWNER_VARIABLES) delete process.env[name];
});

afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function isInstalled(agent: AcpAgentName): boolean {
  return (
    process.env.MOCK_ACP !== "1" &&
    resolveAcpLaunch(agent, currentLookup(process.cwd())) !== undefined
  );
}

describe.skipIf(!ENABLED)("the ACP agents' own skills", () => {
  for (const agent of ACP_AGENT_NAMES) {
    const { label } = ACP_AGENTS[agent];

    it.skipIf(!isInstalled(agent))(
      `${label} lists no skill of its own folders with Machine-local skills off (fails a launch that leaves the CLI reading its own skill folders)`,
      { timeout: TEST_TIMEOUT_MS },
      async () => {
        const slashSkill = agent === "opencode" ? undefined : `${HOME_PREFIX}0`;
        const run = await runAgent(agent, {
          allowLocalSkills: false,
          slashSkill,
        });
        expect(run.requests.length).toBeGreaterThan(0);
        const listed = run.requests.map(skillListing).join("\n");
        expect(listed).not.toContain(HOME_PREFIX);
        expect(listed).not.toContain(PROJECT_PREFIX);
        if (slashSkill !== undefined) {
          for (const body of run.requests) {
            expect(body).not.toContain(MARKER_LINE);
          }
        }
      },
    );

    it.skipIf(!isInstalled(agent))(
      `${label} lists the skills of its own folders with Machine-local skills on (fails a suite that cannot see a loaded skill, which would make the off case pass for nothing)`,
      { timeout: TEST_TIMEOUT_MS },
      async () => {
        const run = await runAgent(agent, { allowLocalSkills: true });
        const listed = run.requests.map(skillListing).join("\n");
        const { home, project } = SKILL_FOLDERS[agent];
        for (const index of home.keys()) {
          expect(listed).toContain(`${HOME_PREFIX}${index}`);
        }
        for (const index of project.keys()) {
          expect(listed).toContain(`${PROJECT_PREFIX}${index}`);
        }
      },
    );
  }
});
