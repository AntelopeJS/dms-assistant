import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { CHILD_SPAWN_FAILED_MESSAGE } from "../../src/constants/child-process.js";
import {
  CODEX_APP_SERVER_LABEL,
  CODEX_CLIENT_NAME,
  CODEX_CONFIG_FILE_NAME,
  CODEX_HOME_INSTRUCTIONS_FILE_NAME,
  CODEX_OWNED_SKILL_SCOPES,
} from "../../src/constants/codex.js";
import { removeCodexHome } from "../../src/providers/codex/home.js";
import {
  type CodexProcess,
  spawnCodexProcess,
} from "../../src/providers/codex/process.js";
import {
  type CodexInstallation,
  isCodexInstallationUsable,
  resolveCodexInstallation,
} from "../../src/providers/codex/resolve-binary.js";
import {
  listedSkillPaths,
  selectSkillsToDisable,
  skillsListResponseSchema,
} from "../../src/providers/codex/skills.js";
import { isRunning, TEST_STOP_GRACES } from "../helpers/processes.js";
import {
  CODEX_FIXTURE,
  type CodexSigtermBehaviour,
  codexOnSigterm,
} from "../helpers/provider-fixtures.js";
import {
  readHomeInstructions,
  removeCodexFolder,
} from "../helpers/codex-home.js";
import { readRecordedPids } from "../helpers/codex-pids.js";

const installation = resolveCodexInstallation();
const TMP_PREFIX = "dms-assistant-codex-";
const MCP_URL = "http://127.0.0.1:1/mcp";
const FAKE_TOKEN = "0123456789abcdef";
const CONVERSATION = "conv-codex-proc";
const SPAWN_TIMEOUT_MS = 60_000;

/**
 * Never throws inside the suite: it is skipped when the extension is absent.
 */
function requireInstallation(): CodexInstallation {
  if (installation === undefined)
    throw new Error("codex extension not installed");
  return installation;
}

const threadStartResultSchema = z.object({
  instructionSources: z.array(z.string()),
});

interface InstructionsCase {
  story: string;
  files: Record<string, string>;
  loaded: string;
}

const AGENTS_RULES = "# agents rules\n";
const CLAUDE_RULES = "# claude rules\n";

const INSTRUCTIONS_CASES: InstructionsCase[] = [
  {
    story: "AGENTS.md",
    files: { "AGENTS.md": AGENTS_RULES },
    loaded: AGENTS_RULES,
  },
  {
    story: "CLAUDE.md alone",
    files: { "CLAUDE.md": CLAUDE_RULES },
    loaded: CLAUDE_RULES,
  },
  {
    story: "AGENTS.md over its CLAUDE.md",
    files: { "AGENTS.md": AGENTS_RULES, "CLAUDE.md": CLAUDE_RULES },
    loaded: AGENTS_RULES,
  },
];

const initializeResultSchema = z.object({
  userAgent: z.string(),
  codexHome: z.string(),
});

describe.skipIf(installation === undefined)("codex app-server process", () => {
  let stateDir: string | undefined;
  let running: CodexProcess | undefined;

  afterEach(async () => {
    await running?.dispose();
    running = undefined;
    if (stateDir !== undefined) await removeCodexFolder(stateDir);
    stateDir = undefined;
  });

  it("ships a binary whose version matches the generated types", () => {
    expect(isCodexInstallationUsable(requireInstallation())).toBe(true);
  });

  it(
    "starts, handshakes, and leaves its isolated home for removeCodexHome to tear down (fails a dispose that removes the home a saved thread lives in)",
    async () => {
      stateDir = await mkdtemp(join(tmpdir(), TMP_PREFIX));
      running = await spawnCodexProcess({
        conversationId: CONVERSATION,
        stateDir,
        installation: requireInstallation(),
        mcpUrl: MCP_URL,
        mcpToken: FAKE_TOKEN,
        hostProjectRoot: stateDir,
        moduleRoots: [],
        skillRoots: [],
        dmsAccess: "full",
        accessTokenUrl: "http://127.0.0.1:1/codex/access-token",
        handlers: {
          onNotification: () => {},
          onServerRequest: async () => ({}),
        },
      });

      const initialized = await running.client.requestDecoded(
        initializeResultSchema,
        "initialize",
        {
          clientInfo: {
            name: CODEX_CLIENT_NAME,
            title: "dms-assistant",
            version: "0.0.1",
          },
          capabilities: null,
        },
      );
      expect(initialized.userAgent).toContain(CODEX_CLIENT_NAME);
      expect(realpathSync.native(initialized.codexHome)).toBe(
        realpathSync.native(running.codexHome),
      );

      running.client.notify("initialized", {});
      const home = running.codexHome;
      expect(existsSync(home)).toBe(true);

      await running.dispose();
      running = undefined;
      expect(existsSync(home)).toBe(true);

      await removeCodexHome(stateDir, CONVERSATION);
      expect(existsSync(home)).toBe(false);
    },
    SPAWN_TIMEOUT_MS,
  );

  it(
    "seeds system skills into a fresh home, and we switch them off",
    async () => {
      stateDir = await mkdtemp(join(tmpdir(), TMP_PREFIX));
      running = await spawnCodexProcess({
        conversationId: CONVERSATION,
        stateDir,
        installation: requireInstallation(),
        mcpUrl: MCP_URL,
        mcpToken: FAKE_TOKEN,
        hostProjectRoot: stateDir,
        moduleRoots: [],
        skillRoots: [],
        dmsAccess: "full",
        accessTokenUrl: "http://127.0.0.1:1/codex/access-token",
        handlers: {
          onNotification: () => {},
          onServerRequest: async () => ({}),
        },
      });
      await running.client.request("initialize", {
        clientInfo: {
          name: CODEX_CLIENT_NAME,
          title: "dms-assistant",
          version: "0.0.1",
        },
        capabilities: null,
      });
      running.client.notify("initialized", {});

      const listed = await running.client.requestDecoded(
        skillsListResponseSchema,
        "skills/list",
        {},
      );
      const seeded = listed.data.flatMap((entry) => entry.skills);
      const owned = seeded.filter((skill) =>
        CODEX_OWNED_SKILL_SCOPES.includes(skill.scope),
      );
      expect(owned.length).toBeGreaterThan(0);

      const disabled = selectSkillsToDisable(listed.data, {
        extraRoots: [],
        localSkillPaths: listedSkillPaths(listed.data),
      });
      expect(new Set(disabled.map((entry) => entry.path))).toEqual(
        new Set(owned.map((skill) => skill.path)),
      );

      const withoutLocals = selectSkillsToDisable(listed.data, {
        extraRoots: [],
        localSkillPaths: new Set(),
      });
      expect(withoutLocals.length).toBe(seeded.length);
    },
    SPAWN_TIMEOUT_MS,
  );
});

describe.skipIf(installation === undefined)(
  "codex app-server project instructions",
  () => {
    let stateDir: string | undefined;
    let running: CodexProcess | undefined;

    afterEach(async () => {
      await running?.dispose();
      running = undefined;
      if (stateDir !== undefined) await removeCodexFolder(stateDir);
      stateDir = undefined;
    });

    it.each(INSTRUCTIONS_CASES)(
      "loads a project's $story as the instructions of its untrusted project, through the home's AGENTS.md (fails a home without the copy, or one that takes CLAUDE.md over the project's AGENTS.md)",
      async ({ files, loaded }) => {
        stateDir = await mkdtemp(join(tmpdir(), TMP_PREFIX));
        const project = join(stateDir, "project");
        await mkdir(project);
        for (const [name, body] of Object.entries(files)) {
          await writeFile(join(project, name), body);
        }
        running = await spawnCodexProcess({
          conversationId: CONVERSATION,
          stateDir,
          installation: requireInstallation(),
          mcpUrl: MCP_URL,
          mcpToken: FAKE_TOKEN,
          hostProjectRoot: project,
          moduleRoots: [],
          skillRoots: [],
          dmsAccess: "full",
          accessTokenUrl: "http://127.0.0.1:1/codex/access-token",
          handlers: {
            onNotification: () => {},
            onServerRequest: async () => ({}),
          },
        });
        await running.client.request("initialize", {
          clientInfo: {
            name: CODEX_CLIENT_NAME,
            title: "dms-assistant",
            version: "0.0.1",
          },
          capabilities: null,
        });
        running.client.notify("initialized", {});

        const started = await running.client.requestDecoded(
          threadStartResultSchema,
          "thread/start",
          { cwd: project, ephemeral: true },
        );

        expect(
          started.instructionSources.map((source) =>
            realpathSync.native(source),
          ),
        ).toEqual([
          join(
            realpathSync.native(running.codexHome),
            CODEX_HOME_INSTRUCTIONS_FILE_NAME,
          ),
        ]);
        expect(readHomeInstructions(running.codexHome)).toBe(loaded);
      },
      SPAWN_TIMEOUT_MS,
    );
  },
);

describe("codex app-server spawn failure", () => {
  const MISSING_BINARY = "/nonexistent/codex";
  const REQUEST_BUDGET_MS = 5_000;

  it(
    "turns an unspawnable binary into a failed request, not a dead sidecar",
    async () => {
      const stateDir = await mkdtemp(join(tmpdir(), TMP_PREFIX));
      const uncaught: Error[] = [];
      const onUncaught = (err: Error): void => {
        uncaught.push(err);
      };
      process.on("uncaughtException", onUncaught);
      try {
        const spawned = await spawnCodexProcess({
          conversationId: CONVERSATION,
          stateDir,
          installation: {
            binaryPath: MISSING_BINARY,
            launchArgs: [],
            pinnedVersion: "0.0.0",
          },
          mcpUrl: MCP_URL,
          mcpToken: FAKE_TOKEN,
          hostProjectRoot: stateDir,
          moduleRoots: [],
          skillRoots: [],
          dmsAccess: "full",
          accessTokenUrl: "http://127.0.0.1:1/codex/access-token",
          handlers: {
            onNotification: () => {},
            onServerRequest: async () => ({}),
          },
        });
        await expect(
          spawned.client.request(
            "initialize",
            {},
            {
              timeoutMs: REQUEST_BUDGET_MS,
            },
          ),
        ).rejects.toThrow(
          `${CODEX_APP_SERVER_LABEL} ${CHILD_SPAWN_FAILED_MESSAGE}`,
        );
        await spawned.dispose();
        expect(uncaught).toEqual([]);
      } finally {
        process.off("uncaughtException", onUncaught);
        await rm(stateDir, { recursive: true, force: true });
      }
    },
    SPAWN_TIMEOUT_MS,
  );
});

interface SigtermCase {
  behaviour: CodexSigtermBehaviour;
  story: string;
}

const SIGTERM_CASES: SigtermCase[] = [
  { behaviour: "linger", story: "keeps writing into its home after SIGTERM" },
  { behaviour: "ignore", story: "ignores SIGTERM until it is killed" },
];

describe("codex app-server teardown", () => {
  const HANDSHAKE_BUDGET_MS = 10_000;
  let stateDir: string | undefined;
  let running: CodexProcess | undefined;

  afterEach(async () => {
    await running?.dispose();
    running = undefined;
    CODEX_FIXTURE.reset();
    if (stateDir !== undefined)
      await rm(stateDir, { recursive: true, force: true });
    stateDir = undefined;
  });

  async function spawnMock(dir: string): Promise<CodexProcess> {
    const mock = resolveCodexInstallation();
    if (mock === undefined) throw new Error("the mock binary did not resolve");
    const spawned = await spawnCodexProcess({
      conversationId: CONVERSATION,
      stateDir: dir,
      installation: mock,
      mcpUrl: MCP_URL,
      mcpToken: FAKE_TOKEN,
      hostProjectRoot: dir,
      moduleRoots: [],
      skillRoots: [],
      dmsAccess: "full",
      accessTokenUrl: "http://127.0.0.1:1/codex/access-token",
      handlers: {
        onNotification: () => {},
        onServerRequest: async () => ({}),
      },
      stopGraces: TEST_STOP_GRACES,
    });
    await spawned.client.request(
      "initialize",
      {},
      { timeoutMs: HANDSHAKE_BUDGET_MS },
    );
    return spawned;
  }

  it.each(SIGTERM_CASES)(
    "resolves dispose only once an app-server that $story is gone, so removeCodexHome leaves no file it wrote behind",
    async ({ behaviour }) => {
      CODEX_FIXTURE.use("simple");
      codexOnSigterm(behaviour);
      stateDir = await mkdtemp(join(tmpdir(), TMP_PREFIX));
      running = await spawnMock(stateDir);
      const { pid, codexHome } = running;
      expect(isRunning(pid)).toBe(true);

      await running.dispose();
      expect(isRunning(pid)).toBe(false);
      expect(await readRecordedPids(stateDir)).toEqual([]);

      await removeCodexHome(stateDir, CONVERSATION);
      expect(existsSync(codexHome)).toBe(false);
    },
    SPAWN_TIMEOUT_MS,
  );

  it(
    "replaces the project's instructions in a kept home, and drops its copy once the project has none (fails a home that keeps the first copy)",
    async () => {
      CODEX_FIXTURE.use("simple");
      stateDir = await mkdtemp(join(tmpdir(), TMP_PREFIX));
      const instructions = join(stateDir, "AGENTS.md");
      await writeFile(instructions, AGENTS_RULES);
      const first = await spawnMock(stateDir);
      expect(readHomeInstructions(first.codexHome)).toBe(AGENTS_RULES);
      await first.dispose();

      await writeFile(instructions, CLAUDE_RULES);
      running = await spawnMock(stateDir);
      expect(readHomeInstructions(running.codexHome)).toBe(CLAUDE_RULES);
      await running.dispose();

      await rm(instructions);
      running = await spawnMock(stateDir);
      expect(
        existsSync(join(running.codexHome, CODEX_HOME_INSTRUCTIONS_FILE_NAME)),
      ).toBe(false);
    },
    SPAWN_TIMEOUT_MS,
  );

  it(
    "hands every caller the same teardown",
    async () => {
      CODEX_FIXTURE.use("simple");
      codexOnSigterm("linger");
      stateDir = await mkdtemp(join(tmpdir(), TMP_PREFIX));
      running = await spawnMock(stateDir);
      const { pid } = running;

      const first = running.dispose();
      await running.dispose();
      expect(isRunning(pid)).toBe(false);
      await first;
    },
    SPAWN_TIMEOUT_MS,
  );

  it(
    "prepares a reopened conversation's home only once the previous app-server let go of it",
    async () => {
      CODEX_FIXTURE.use("simple");
      codexOnSigterm("ignore");
      stateDir = await mkdtemp(join(tmpdir(), TMP_PREFIX));
      const previous = await spawnMock(stateDir);
      const released = previous.dispose();
      codexOnSigterm("die");
      running = await spawnMock(stateDir);
      await released;

      expect(running.codexHome).toBe(previous.codexHome);
      expect(existsSync(join(running.codexHome, CODEX_CONFIG_FILE_NAME))).toBe(
        true,
      );
    },
    SPAWN_TIMEOUT_MS,
  );
});
