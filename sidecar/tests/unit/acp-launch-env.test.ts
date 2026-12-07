import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { spawnAcpProcess } from "../../src/providers/acp/process.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dms-assistant-acp-env-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const WRITE_VARIABLE = `
const { writeFileSync } = require("node:fs");
writeFileSync(process.argv[1], process.env.OPENCODE_DISABLE_EXTERNAL_SKILLS ?? "unset");
setTimeout(() => {}, 5000);
`;

async function variableSeenBy(
  env: Readonly<Record<string, string>> | undefined,
): Promise<string> {
  const file = join(dir, "seen.txt");
  const agent = spawnAcpProcess({
    agent: "opencode",
    launch: {
      command: process.execPath,
      args: ["-e", WRITE_VARIABLE, file],
      env,
    },
    hostProjectRoot: dir,
    handlers: {
      onNotification: () => {},
      onServerRequest: () => Promise.reject(new Error("none")),
      onAbort: () => {},
    },
  });
  try {
    await expect
      .poll(() => readFile(file, "utf8").catch(() => ""))
      .not.toBe("");
    return await readFile(file, "utf8");
  } finally {
    await agent.dispose();
  }
}

it("starts the agent with the variables its launch carries (fails a spawn that drops the launch's environment, which leaves OpenCode loading the owner's local skills)", async () => {
  expect(await variableSeenBy({ OPENCODE_DISABLE_EXTERNAL_SKILLS: "1" })).toBe(
    "1",
  );
});

it("starts an agent whose launch carries none without the variable (fails a spawn that sets it for every agent)", async () => {
  expect(await variableSeenBy(undefined)).toBe("unset");
});
