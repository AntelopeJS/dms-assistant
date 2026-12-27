import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as sdk from "@anthropic-ai/claude-agent-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveResumableSession } from "../../src/providers/claude/saved-session.js";

const SESSION = "3f0c3a52-6c1d-4c57-9d0e-0a4f6f5f1c11";

describe("the saved session of a member's conversation", () => {
  let dir: string;
  let machineDir: string;
  let memberDir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "claude-saved-session-"));
    machineDir = join(dir, "machine");
    memberDir = join(dir, "member");
    vi.stubEnv("CLAUDE_CONFIG_DIR", machineDir);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  async function writeCutTranscript(configDir: string): Promise<void> {
    const cwd = await realpath(process.cwd());
    const project = join(
      configDir,
      "projects",
      cwd.replaceAll(/[^A-Za-z0-9]/g, "-"),
    );
    await mkdir(project, { recursive: true });
    const line = JSON.stringify({
      type: "user",
      uuid: "7a1d1c1e-8f5a-4a7e-8a43-3f1f0e6b2d10",
      parentUuid: null,
      sessionId: SESSION,
      timestamp: "2026-01-01T00:00:00.000Z",
      cwd,
      isSidechain: false,
      message: { role: "user", content: "How many open orders?" },
    });
    await writeFile(
      join(project, `${SESSION}.jsonl`),
      `${line}\n${line.slice(0, 40)}`,
    );
  }

  const resumable = (configDir: string) =>
    resolveResumableSession(sdk, SESSION, { CLAUDE_CONFIG_DIR: configDir });

  it("is found in the member's config directory (fails a lookup in the sidecar's own)", async () => {
    await writeCutTranscript(memberDir);
    expect(await resumable(memberDir)).toBe(SESSION);
  });

  it("is never one the machine's login holds (fails a lookup in both directories)", async () => {
    await writeCutTranscript(machineDir);
    expect(await resumable(memberDir)).toBeNull();
    expect(await resumable(machineDir)).toBe(SESSION);
  });
});
