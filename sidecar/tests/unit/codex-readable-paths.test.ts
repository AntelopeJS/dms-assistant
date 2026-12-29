import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { codexReadablePaths } from "../../src/providers/codex/readable-paths.js";

describe("what Codex may read beside the project", () => {
  let home: string;

  beforeEach(() => {
    home = realpathSync.native(mkdtempSync(join(tmpdir(), "codex-readable-")));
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

  it("opens the repository around the project, unless it holds the home folder, where only its git data opens (fails a profile that opens the whole home to a person who keeps dotfiles in git)", async () => {
    const repository = join(home, "shop");
    const project = join(repository, "app");
    mkdirSync(project, { recursive: true });
    execFileSync("git", ["init", "--quiet", home]);
    const inDotfiles = await readableFrom(project);
    expect(inDotfiles.repositoryRoot).toBeUndefined();
    expect(inDotfiles.toolPaths).toContain(join(home, ".git"));
    expect(inDotfiles.toolPaths).not.toContain(home);

    execFileSync("git", ["init", "--quiet", repository]);
    const inShop = await readableFrom(project);
    expect(inShop.repositoryRoot).toBe(repository);
  });
});
