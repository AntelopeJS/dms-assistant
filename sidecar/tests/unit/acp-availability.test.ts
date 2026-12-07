import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ACP_AGENT_NAMES,
  ACP_AGENTS,
  type AcpAgentName,
} from "../../src/constants/acp-agents.js";
import { checkAcpAgent } from "../../src/providers/acp/check.js";
import {
  type CliLookup,
  resolveAcpLaunch,
} from "../../src/providers/acp/cli.js";
import { acpSignInOf } from "../../src/providers/acp/sign-in.js";
import { getProviderStatuses } from "../../src/providers/registry.js";
import { PROVIDER_NAMES } from "../../src/state/types.js";
import {
  acpMissing,
  acpSignedOut,
  resetMockAcp,
  useMockAcp,
} from "../helpers/acp-fixtures.js";

/** The project an agent is started in must exist: the process is spawned with it as its working directory. */
let HOST = { hostProjectRoot: "", allowLocalSkills: false };

beforeEach(async () => {
  HOST = {
    hostProjectRoot: await mkdtemp(path.join(tmpdir(), "dms-assistant-acp-")),
    allowLocalSkills: false,
  };
});

afterEach(async () => {
  resetMockAcp();
  await rm(HOST.hostProjectRoot, { recursive: true, force: true });
});

describe.each(ACP_AGENT_NAMES)("availability of %s", (agent) => {
  const { label, npmPackage, signInCommand } = ACP_AGENTS[agent];

  beforeEach(() => useMockAcp());

  it("is available when its CLI is installed and nobody has found it signed out (fails a status that waits for a sign-in nobody has checked)", () => {
    expect(getProviderStatuses(HOST)[agent]).toEqual({
      available: true,
      label,
      tier: "acp",
      signInCommand,
      npmPackage,
    });
  });

  it("names the package to install when its CLI is missing (fails a status that reports a missing CLI as a sign-in problem)", () => {
    acpMissing(agent);
    expect(getProviderStatuses(HOST)[agent]).toEqual({
      available: false,
      code: "acp_cli_missing",
      reason: `Install ${npmPackage} to enable ${label}.`,
      label,
      tier: "acp",
      signInCommand,
      npmPackage,
    });
  });

  it("is signed out once a check finds the agent refusing a session, and names the command to sign in with (fails a check that records nothing, or a reason that does not name the command)", async () => {
    acpSignedOut(agent);
    await checkAcpAgent(agent, HOST);
    expect(acpSignInOf(agent)).toBe("signed-out");
    const status = getProviderStatuses(HOST)[agent];
    expect(status).toMatchObject({
      available: false,
      code: "acp_not_signed_in",
      reason: `Run \`${signInCommand}\` in a terminal to sign in to ${label}, then check again.`,
    });
  });

  it("flips from signed out to signed in on the next check once the agent accepts a session (fails a check that keeps the agent signed out for good)", async () => {
    acpSignedOut(agent);
    await checkAcpAgent(agent, HOST);
    expect(getProviderStatuses(HOST)[agent].available).toBe(false);
    acpSignedOut();
    await checkAcpAgent(agent, HOST);
    expect(acpSignInOf(agent)).toBe("signed-in");
    expect(getProviderStatuses(HOST)[agent]).toMatchObject({ available: true });
  });

  it("stays unchecked when the CLI is missing, since nothing was asked of it (fails a check that records a sign-in it never asked about)", async () => {
    acpMissing(agent);
    await checkAcpAgent(agent, HOST);
    expect(acpSignInOf(agent)).toBe("unchecked");
  });

  it("leaves the other agents as they were (fails a check that records its answer for every agent)", async () => {
    acpSignedOut(agent);
    await checkAcpAgent(agent, HOST);
    const others = ACP_AGENT_NAMES.filter((other) => other !== agent);
    for (const other of others) {
      expect(getProviderStatuses(HOST)[other].available).toBe(true);
    }
  });
});

describe("the statuses of every provider", () => {
  it("come in the order the dashboards list them, native providers first (fails a status map built in table order, ahead of the native providers)", () => {
    useMockAcp();
    expect(Object.keys(getProviderStatuses(HOST))).toEqual([...PROVIDER_NAMES]);
    expect(getProviderStatuses(HOST).claude).toMatchObject({
      label: "Anthropic (Claude)",
      tier: "native",
    });
    expect(getProviderStatuses(HOST).claude).not.toHaveProperty("npmPackage");
    expect(getProviderStatuses(HOST).claude).not.toHaveProperty(
      "signInCommand",
    );
  });
});

/** A project that need not exist: the lookups below read a machine described by `lookup`, not this one. */
const PROJECT = path.resolve("/srv/dms-project");

/** A machine whose files are the paths in `files`, on `platform`. */
function lookup(
  platform: NodeJS.Platform,
  files: readonly string[],
  pathEntries: readonly string[],
): CliLookup {
  const separator = platform === "win32" ? ";" : ":";
  return {
    hostProjectRoot: PROJECT,
    platform,
    env: { PATH: pathEntries.join(separator), ComSpec: "C:\\Windows\\cmd.exe" },
    isFile: (file) => files.includes(file),
  };
}

describe.each(ACP_AGENT_NAMES)(
  "finding the CLI of %s",
  (agent: AcpAgentName) => {
    const { command, args } = ACP_AGENTS[agent];
    const projectBin = path.join(PROJECT, "node_modules", ".bin", command);
    const onPath = path.join("/usr/local/bin", command);

    it("prefers the project's own install over the one on the PATH (fails a lookup that reads the PATH first)", () => {
      expect(
        resolveAcpLaunch(
          agent,
          lookup("linux", [projectBin, onPath], ["/usr/local/bin"]),
        ),
      ).toMatchObject({ command: projectBin, args: [...args] });
    });

    it("falls back to the PATH (fails a lookup that reads only the project)", () => {
      expect(
        resolveAcpLaunch(agent, lookup("linux", [onPath], ["/usr/local/bin"])),
      ).toMatchObject({ command: onPath, args: [...args] });
    });

    it("finds nothing when the CLI is nowhere, rather than guessing a path (fails a lookup that answers the bare command name)", () => {
      expect(
        resolveAcpLaunch(agent, lookup("linux", [], ["/usr/local/bin"])),
      ).toBeUndefined();
    });

    it("starts a Windows .cmd shim through cmd.exe, with its path quoted (fails a launch that spawns the shim itself, which Node refuses)", () => {
      const shim = path.join(PROJECT, "node_modules", ".bin", `${command}.cmd`);
      const launch = resolveAcpLaunch(agent, lookup("win32", [shim], []));
      expect(launch).toMatchObject({
        command: "C:\\Windows\\cmd.exe",
        args: ["/d", "/s", "/c", `"${[`"${shim}"`, ...args].join(" ")}"`],
        windowsVerbatimArguments: true,
      });
    });

    it("starts a Windows executable directly (fails a launch that wraps every Windows file in cmd.exe)", () => {
      const exe = path.join("C:\\tools", `${command}.exe`);
      const launch = resolveAcpLaunch(
        agent,
        lookup("win32", [exe], ["C:\\tools"]),
      );
      expect(launch).toMatchObject({ command: exe, args: [...args] });
    });
  },
);

const SKILLS_ENV = "OPENCODE_DISABLE_EXTERNAL_SKILLS";

describe("the environment an agent's launch carries", () => {
  const onPath = (agent: AcpAgentName) =>
    path.join("/usr/local/bin", ACP_AGENTS[agent].command);

  it.each(ACP_AGENT_NAMES)(
    "sets the switch that stops OpenCode reading ~/.claude/skills on OpenCode's launch only, whether the agent is its CLI or the stub (fails a launch that leaves OpenCode to load the owner's local skills on its own, or one that sets the switch for Gemini or Copilot too)",
    (agent) => {
      const real = resolveAcpLaunch(
        agent,
        lookup("linux", [onPath(agent)], ["/usr/local/bin"]),
      );
      const stub = resolveAcpLaunch(agent, {
        ...lookup("linux", [], []),
        env: { MOCK_ACP: "1" },
      });
      const expected = agent === "opencode" ? "1" : undefined;
      expect(real?.env?.[SKILLS_ENV]).toBe(expected);
      expect(stub?.env?.[SKILLS_ENV]).toBe(expected);
    },
  );
});
