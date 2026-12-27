import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  realpath,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACP_AGENTS,
  type AcpAgentName,
} from "../../src/constants/acp-agents.js";
import type { AcpLaunch } from "../../src/providers/acp/cli.js";
import { type JsonValue, JsonValueSchema } from "../../src/protocol/json.js";
import {
  applyLocalSkillsSwitch,
  type LocalSkillsContext,
} from "../../src/providers/acp/local-skills.js";

const SCRATCH_PREFIX = "dms-assistant-acp-local-skills-";
const BASE_LAUNCH: AcpLaunch = { command: "agent", args: ["--acp"] };

let root: string;
let home: string;
let project: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), SCRATCH_PREFIX)));
  home = path.join(root, "home");
  project = path.join(root, "project");
  await mkdir(home, { recursive: true });
  await mkdir(project, { recursive: true });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

function contextOf(
  overrides: Partial<LocalSkillsContext> = {},
): LocalSkillsContext {
  return {
    allowLocalSkills: false,
    hostProjectRoot: project,
    env: {},
    homeDir: home,
    ...overrides,
  };
}

async function launchOf(
  agent: AcpAgentName,
  overrides: Partial<LocalSkillsContext> = {},
): Promise<AcpLaunch> {
  return applyLocalSkillsSwitch(agent, BASE_LAUNCH, contextOf(overrides));
}

/** The folder the agent starts on, as its variable names it. */
async function linkedRootOf(
  agent: AcpAgentName,
  overrides: Partial<LocalSkillsContext> = {},
): Promise<string> {
  const change = ACP_AGENTS[agent].localSkillsOff;
  if (change.kind !== "settings-home") throw new Error("not a folder switch");
  const launch = await launchOf(agent, overrides);
  const variable = Object.entries(launch.env ?? {}).find(
    ([name]) => name === change.variable,
  );
  if (variable === undefined) throw new Error("no folder variable");
  return variable[1];
}

async function settingsOf(folder: string): Promise<JsonValue> {
  return JsonValueSchema.parse(
    JSON.parse(await readFile(path.join(folder, "settings.json"), "utf8")),
  );
}

async function ownerFile(relative: string, content: string): Promise<string> {
  const file = path.join(home, ".copilot", relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  return file;
}

describe("a launch with Machine-local skills on", () => {
  it.each(["gemini", "copilot", "opencode"] as const)(
    "is the launch as it is for %s, and builds no folder (fails a switch that applies with the setting on)",
    async (agent) => {
      const launch = await launchOf(agent, { allowLocalSkills: true });
      expect(launch).toBe(BASE_LAUNCH);
    },
  );
});

describe("a Gemini CLI launch with Machine-local skills off", () => {
  it("starts on a home whose .gemini turns skills off and keeps the owner's other settings (fails a switch that drops the owner's settings, or one that leaves skills on)", async () => {
    const owner = path.join(home, ".gemini");
    await mkdir(owner, { recursive: true });
    await writeFile(
      path.join(owner, "settings.json"),
      '{ "theme": "dark", "skills": { "paths": ["a"] } }',
    );
    const linked = await linkedRootOf("gemini");
    expect(await settingsOf(path.join(linked, ".gemini"))).toEqual({
      theme: "dark",
      skills: { paths: ["a"], enabled: false },
    });
  });

  it("links the owner's GEMINI_CLI_HOME instead of ~/.gemini when the owner set it (fails a switch that reads the default folder whatever the owner's variable says)", async () => {
    const elsewhere = path.join(root, "elsewhere");
    await mkdir(path.join(elsewhere, ".gemini"), { recursive: true });
    await writeFile(
      path.join(elsewhere, ".gemini", "oauth_creds.json"),
      "token",
    );
    const linked = await linkedRootOf("gemini", {
      env: { GEMINI_CLI_HOME: elsewhere },
    });
    expect(
      await readFile(path.join(linked, ".gemini", "oauth_creds.json"), "utf8"),
    ).toBe("token");
  });
});

describe("a GitHub Copilot CLI launch with Machine-local skills off", () => {
  it("starts on a folder that ignores the skills of every filesystem root it could read (fails a switch that ignores no location)", async () => {
    const linked = await linkedRootOf("copilot");
    expect(await settingsOf(linked)).toEqual({
      ignoredSkillsLocations: [path.parse(project).root],
    });
  });

  it("reads the owner's settings with comments, keeps their strings and joins their ignored locations (fails a reader that chokes on comments, cuts a // inside a string, or replaces the owner's locations)", async () => {
    await ownerFile(
      "settings.json",
      `// written by copilot\n{\n  /* block */ "url": "http://example.test//x",\n  "ignoredSkillsLocations": ["/opt/skills", ${JSON.stringify(path.parse(project).root)}]\n}\n`,
    );
    const linked = await linkedRootOf("copilot");
    expect(await settingsOf(linked)).toEqual({
      url: "http://example.test//x",
      ignoredSkillsLocations: ["/opt/skills", path.parse(project).root],
    });
  });

  it("links every entry of the owner's folder but its settings, and a write through a file link reaches the owner's file (fails a copy of the sign-in, which would leave the owner's file stale)", async () => {
    const config = await ownerFile("config.json", "signed in");
    await ownerFile("session-state/abc/events.jsonl", "history");
    const linked = await linkedRootOf("copilot");
    expect(
      (await lstat(path.join(linked, "config.json"))).isSymbolicLink(),
    ).toBe(true);
    expect(
      await readFile(
        path.join(linked, "session-state/abc/events.jsonl"),
        "utf8",
      ),
    ).toBe("history");
    await writeFile(path.join(linked, "config.json"), "refreshed");
    expect(await readFile(config, "utf8")).toBe("refreshed");
    expect(
      (await lstat(path.join(linked, "settings.json"))).isSymbolicLink(),
    ).toBe(false);
  });
});

describe("the sessions an agent stored in its linked folder", () => {
  it.each([
    ["copilot", ".copilot", "session-state/own/events.jsonl"],
    ["copilot", ".copilot", "session-store.db"],
    ["gemini", ".gemini", "tmp/project/chats/own.jsonl"],
    ["gemini", ".gemini", "history/project/.project_root"],
  ] as const)(
    "keeps the sessions %s stored before the owner's %s had any, in %s (fails a build that deletes them for a link, so their conversations cannot be reopened)",
    async (agent, folder, session) => {
      const linked = await linkedRootOf(agent);
      const inLinked = agent === "gemini" ? path.join(linked, folder) : linked;
      const own = path.join(inLinked, session);
      await mkdir(path.dirname(own), { recursive: true });
      await writeFile(own, "the chat's session");
      const entry = session.split("/")[0] ?? session;
      const theirs = path.join(home, folder, session.replace("own", "theirs"));
      await mkdir(path.dirname(theirs), { recursive: true });
      await writeFile(theirs, "the owner's session");
      await linkedRootOf(agent);
      expect(await readFile(own, "utf8")).toBe("the chat's session");
      expect((await lstat(path.join(inLinked, entry))).isSymbolicLink()).toBe(
        false,
      );
    },
  );
});

describe("the linked folder of a GitHub Copilot CLI launch", () => {
  it("changes nothing when it runs again (fails a build that rewrites the settings or the links at every launch)", async () => {
    await ownerFile("config.json", "signed in");
    await ownerFile("settings.json", "{}");
    const linked = await linkedRootOf("copilot");
    const aged = new Date(1_000_000);
    await utimes(path.join(linked, "settings.json"), aged, aged);
    const before = await lstat(path.join(linked, "config.json"));
    await linkedRootOf("copilot");
    expect((await stat(path.join(linked, "settings.json"))).mtime).toEqual(
      aged,
    );
    expect((await lstat(path.join(linked, "config.json"))).ino).toBe(
      before.ino,
    );
  });

  it("builds the same folder twice at once (fails a build that races itself into an error)", async () => {
    await ownerFile("config.json", "signed in");
    await ownerFile("session-state/abc/events.jsonl", "history");
    const [first, second] = await Promise.all([
      linkedRootOf("copilot"),
      linkedRootOf("copilot"),
    ]);
    expect(first).toBe(second);
    expect(await readFile(path.join(first, "config.json"), "utf8")).toBe(
      "signed in",
    );
  });

  it("replaces a file the agent made where the owner's folder has an entry (fails a build that keeps it, which would hide the owner's sign-in)", async () => {
    await ownerFile("config.json", "signed in");
    const linked = await linkedRootOf("copilot");
    await rm(path.join(linked, "config.json"));
    await writeFile(path.join(linked, "config.json"), "made by the agent");
    await linkedRootOf("copilot");
    expect(await readFile(path.join(linked, "config.json"), "utf8")).toBe(
      "signed in",
    );
  });

  it("replaces another folder the agent made where the owner's folder has an entry, and a link to somewhere else (fails a build that keeps either)", async () => {
    await ownerFile("session-state/abc/events.jsonl", "history");
    await ownerFile("logs/a.log", "log");
    const linked = await linkedRootOf("copilot");
    await rm(path.join(linked, "logs"));
    await mkdir(path.join(linked, "logs/own"), { recursive: true });
    await rm(path.join(linked, "session-state"));
    await symlink(project, path.join(linked, "session-state"));
    await linkedRootOf("copilot");
    expect(await readlink(path.join(linked, "session-state"))).toBe(
      path.join(home, ".copilot", "session-state"),
    );
    expect(await readFile(path.join(linked, "logs/a.log"), "utf8")).toBe("log");
  });

  it("keeps what only its own folder holds (fails a build that empties the folder first)", async () => {
    const linked = await linkedRootOf("copilot");
    await writeFile(path.join(linked, "own.txt"), "mine");
    await linkedRootOf("copilot");
    expect(await readFile(path.join(linked, "own.txt"), "utf8")).toBe("mine");
  });

  it("starts on settings alone when the owner has no folder (fails a build that needs the owner's folder)", async () => {
    const linked = await linkedRootOf("copilot");
    expect(await settingsOf(linked)).toEqual({
      ignoredSkillsLocations: [path.parse(project).root],
    });
  });

  it("starts on the switch alone and warns when the owner's settings are no JSON object (fails a build that crashes on, or silently keeps, a settings file it cannot read)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await ownerFile("settings.json", "{ not json");
    const linked = await linkedRootOf("copilot");
    expect(await settingsOf(linked)).toEqual({
      ignoredSkillsLocations: [path.parse(project).root],
    });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("uses the owner's COPILOT_HOME in place of ~/.copilot (fails a switch that reads the default folder whatever the owner's variable says)", async () => {
    const elsewhere = path.join(root, "copilot-elsewhere");
    await mkdir(elsewhere, { recursive: true });
    await writeFile(path.join(elsewhere, "config.json"), "there");
    await ownerFile("config.json", "default");
    const linked = await linkedRootOf("copilot", {
      env: { COPILOT_HOME: elsewhere },
    });
    expect(await readFile(path.join(linked, "config.json"), "utf8")).toBe(
      "there",
    );
  });

  it("gives each project its own folder and the same project the same one (fails a folder shared by two projects, or one that moves between launches)", async () => {
    const other = path.join(root, "other-project");
    await mkdir(other, { recursive: true });
    const first = await linkedRootOf("copilot");
    expect(await linkedRootOf("copilot")).toBe(first);
    expect(await linkedRootOf("copilot", { hostProjectRoot: other })).not.toBe(
      first,
    );
  });

  it("builds a folder outside the project (fails a folder inside the project tree, which would point at the owner's sign-in from there)", async () => {
    const linked = await linkedRootOf("copilot");
    expect(path.relative(project, linked).startsWith("..")).toBe(true);
  });

  it("links on Windows too: a folder as a junction, a file as a symlink (fails a platform branch that skips an entry)", async () => {
    await ownerFile("config.json", "signed in");
    await ownerFile("session-state/abc/events.jsonl", "history");
    const linked = await linkedRootOf("copilot", { platform: "win32" });
    expect(await readFile(path.join(linked, "config.json"), "utf8")).toBe(
      "signed in",
    );
    expect(
      await readFile(
        path.join(linked, "session-state/abc/events.jsonl"),
        "utf8",
      ),
    ).toBe("history");
  });
});

describe("an OpenCode launch with Machine-local skills off", () => {
  it("denies the skill tool and keeps the launch's own variables (fails a switch that leaves the tool allowed, or drops OPENCODE_DISABLE_EXTERNAL_SKILLS)", async () => {
    const launch = await applyLocalSkillsSwitch(
      "opencode",
      { ...BASE_LAUNCH, env: { OPENCODE_DISABLE_EXTERNAL_SKILLS: "1" } },
      contextOf(),
    );
    expect(launch.env).toEqual({
      OPENCODE_DISABLE_EXTERNAL_SKILLS: "1",
      OPENCODE_PERMISSION: '{"skill":"deny"}',
    });
  });

  it("merges the owner's permissions and overrides their skill rule (fails a switch that replaces the owner's permissions, or one that lets their skill rule win)", async () => {
    const launch = await launchOf("opencode", {
      env: {
        OPENCODE_PERMISSION: '{"bash":"allow","skill":{"*":"allow"}}',
      },
    });
    expect(JSON.parse(launch.env?.OPENCODE_PERMISSION ?? "")).toEqual({
      bash: "allow",
      skill: "deny",
    });
  });

  it("starts on the switch alone and warns when the owner's value is no JSON object (fails a launch that crashes on it, or hands it on)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const launch = await launchOf("opencode", {
      env: { OPENCODE_PERMISSION: "allow" },
    });
    expect(launch.env?.OPENCODE_PERMISSION).toBe('{"skill":"deny"}');
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
