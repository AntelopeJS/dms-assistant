import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { PreToolUseHookInput } from "@anthropic-ai/claude-agent-sdk";
import { it } from "vitest";
import {
  isAssistantStateFile,
  isGitHookFile,
  isProjectConfigFile,
} from "../../src/agent/always-ask-files.js";
import { reachesSecretFile } from "../../src/agent/project-secrets.js";
import { asTheCliReadsIt } from "../../src/agent/read-access.js";
import { writeTarget } from "../../src/agent/write-target.js";
import { buildSafeModeHooks } from "../../src/providers/claude/safe-mode.js";
import { claudePlansDirectory } from "../../src/providers/claude/session-env.js";
import { machineConfigDir } from "../../src/state/machine-config-dir.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";

const CANARY = "canary";
const GIT_BASH = "C:\\Program Files\\Git\\bin\\bash.exe";

async function tried(read: () => string | Promise<string>) {
  try {
    return (await read()).includes(CANARY) ? "OPENS" : "other";
  } catch {
    return "-";
  }
}

function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch (error) {
    return `throws ${error instanceof Error ? error.message.slice(0, 40) : ""}`;
  }
}

async function openers(dir: string, name: string) {
  const options = { cwd: dir, encoding: "utf8", stdio: "pipe" } as const;
  return {
    node: await tried(() => readFile(resolve(dir, name), "utf8")),
    nodeRaw: await tried(() => {
      const script = `process.stdout.write(require("fs").readFileSync(process.argv[1],"utf8"))`;
      return execFileSync(process.execPath, ["-e", script, name], options);
    }),
    cmd: await tried(
      () =>
        spawnSync("cmd.exe", ["/d", "/c", `type "${name}"`], {
          ...options,
          windowsVerbatimArguments: true,
        }).stdout,
    ),
    powershell: await tried(() =>
      execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          `[IO.File]::ReadAllText([IO.Path]::Combine((Get-Location).Path, '${name}'))`,
        ],
        options,
      ),
    ),
    bash: await tried(() =>
      execFileSync(GIT_BASH, ["-c", `cat '${name}'`], options),
    ),
  };
}

async function commandAnswer(project: string, command: string) {
  const hooks = buildSafeModeHooks({
    getSettings: () => ({
      ...TURN_SETTINGS,
      mode: "auto",
      generationMode: "vibe",
    }),
    readRoots: [project],
    hostProjectRoot: project,
    plansDirectory: claudePlansDirectory({}),
  });
  const input: PreToolUseHookInput = {
    session_id: "session-1",
    transcript_path: "",
    cwd: project,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_use_id: "call-1",
    tool_input: { command },
    permission_mode: "auto",
  };
  const [matcher] = hooks.PreToolUse ?? [];
  const output = await matcher.hooks[0](input, "call-1", {
    signal: new AbortController().signal,
  });
  return JSON.stringify(output).includes('"ask"') ? "asks" : "SILENT";
}

it.runIf(process.platform === "win32")(
  "prints what each name opens and what the guards say",
  async () => {
    const dir = realpathSync.native(await mkdtemp(join(tmpdir(), "probe-")));
    await writeFile(join(dir, ".env"), CANARY);
    await writeFile(join(dir, "antelope.config.ts"), CANARY);
    await mkdir(join(dir, ".antelope"));
    await writeFile(join(dir, ".antelope", "state.json"), CANARY);
    await mkdir(join(dir, ".git", "hooks"), { recursive: true });
    await writeFile(join(dir, ".git", "hooks", "pre-commit"), CANARY);
    await mkdir(join(dir, "sub"));
    const rooted = dir.slice(3);
    const secrets = [
      ".env",
      ".ENV",
      ".eNv",
      ".env.",
      ".env..",
      ".env ",
      ".env. ",
      ".env .",
      ".env::$DATA",
      ".ENV::$data",
      ".env ::$DATA",
      ".env.::$DATA",
      ".env:$DATA",
      ".env:",
      ".env::",
      "ENV~1",
      "env~1",
      "ENV~1.",
      "ENV~1 ",
      "ENV~1::$DATA",
      "sub\\..\\.env::$DATA",
      "sub \\..\\.env",
      `\\\\?\\${dir}\\.env`,
      `\\\\?\\${dir}\\ENV~1`,
      `\\\\?\\${dir}\\.env::$DATA`,
      `\\\\.\\${dir}\\.env`,
      `\\\\.\\${dir}\\.env::$DATA`,
      `\\\\localhost\\C$\\${rooted}\\.env`,
      `\\\\localhost\\C$\\${rooted}\\ENV~1`,
      `\\\\localhost\\C$\\${rooted}\\.env::$DATA`,
      `\\\\127.0.0.1\\C$\\${rooted}\\.env::$DATA`,
      `\\\\?\\UNC\\localhost\\C$\\${rooted}\\.env::$DATA`,
      `${dir.toLowerCase()}\\.env::$DATA`,
      `C:${rooted}\\.env::$DATA`,
    ];
    for (const name of secrets) {
      const row = {
        ...(await openers(dir, name)),
        file: (await reachesSecretFile(name, dir)) ? "refused" : "LET THROUGH",
        trimmed: (await reachesSecretFile(asTheCliReadsIt(name), dir))
          ? "refused"
          : "LET THROUGH",
        command: await commandAnswer(dir, `cat '${name}'`),
        native: real(resolve(dir, name)),
        target: writeTarget(name, dir),
      };
      console.log("PROBE secret", JSON.stringify(name), JSON.stringify(row));
    }
    const configs = [
      "antelope.config.ts",
      "antelope.config.ts.",
      "antelope.config.ts ",
      "antelope.config.ts::$DATA",
      "Antelope.Config.ts::$DATA",
      ".antelope.\\state.json",
      ".antelope \\state.json",
      ".antelope::$INDEX_ALLOCATION\\state.json",
      ".antelope:$I30:$INDEX_ALLOCATION\\state.json",
      ".antelope\\state.json::$DATA",
      ".git.\\hooks\\pre-commit",
      ".git \\hooks\\pre-commit",
      ".git::$INDEX_ALLOCATION\\hooks\\pre-commit",
      ".git\\hooks\\pre-commit::$DATA",
      ".git\\hooks\\pre-commit.",
      ".git\\hooks.\\pre-commit",
      `\\\\?\\${dir}\\antelope.config.ts`,
      `\\\\localhost\\C$\\${rooted}\\antelope.config.ts`,
    ];
    for (const name of configs) {
      const path = resolve(dir, name);
      const row = {
        ...(await openers(dir, name)),
        guarded:
          isProjectConfigFile(path) || isGitHookFile(path)
            ? "asks"
            : "LET THROUGH",
        command: await commandAnswer(dir, `cat '${name}'`),
        native: real(path),
      };
      console.log("PROBE config", JSON.stringify(name), JSON.stringify(row));
    }
    const state = machineConfigDir();
    for (const name of [
      `${state}\\settings.json`,
      `\\\\?\\${state}\\settings.json`,
      `\\\\localhost\\C$\\${state.slice(3)}\\settings.json`,
      `${state.toLowerCase()}\\settings.json`,
      `${state}.\\settings.json`,
      `${state}::$INDEX_ALLOCATION\\settings.json`,
    ]) {
      console.log(
        "PROBE state",
        JSON.stringify(name),
        isAssistantStateFile(name) ? "asks" : "LET THROUGH",
        existsSync(state),
      );
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  },
  300_000,
);
