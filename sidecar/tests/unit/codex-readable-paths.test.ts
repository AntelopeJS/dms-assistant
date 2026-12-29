import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { codexReadablePaths } from "../../src/providers/codex/readable-paths.js";

describe("what Codex may read beside the project", () => {
  let home: string;
  let fullHome: string;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "codex-readable-"));
    fullHome = realpathSync.native(home);
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });

  function readableFrom(hostProjectRoot: string) {
    return codexReadablePaths({
      hostProjectRoot,
      codexBinary: join(home, "tools", "codex", "bin", "codex"),
      skillRoots: [],
      temporaryFolder: home,
    });
  }

  it("opens the repository around the project, unless it holds the home folder, where only its git data opens (fails a profile that opens the whole home to a person who keeps dotfiles in git, or that compares the home's short Windows path with git's full one)", async () => {
    const repository = join(home, "shop");
    const project = join(repository, "app");
    mkdirSync(project, { recursive: true });
    execFileSync("git", ["init", "--quiet", home]);
    const inDotfiles = await readableFrom(project);
    expect(inDotfiles.repositoryRoot).toBeUndefined();
    expect(inDotfiles.toolPaths).toContain(join(fullHome, ".git"));
    expect(inDotfiles.toolPaths).not.toContain(home);
    expect(inDotfiles.toolPaths).not.toContain(fullHome);

    execFileSync("git", ["init", "--quiet", repository]);
    const inShop = await readableFrom(project);
    expect(inShop.repositoryRoot).toBe(join(fullHome, "shop"));
  });
});
