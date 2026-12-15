import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureScratchDir } from "../../src/host/scratch-dir.js";

let root: string;

const status = (): string =>
  execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
    cwd: root,
    encoding: "utf8",
  });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dms-assistant-scratch-"));
  execFileSync("git", ["init", "--quiet"], { cwd: root });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("the project's scratch folder", () => {
  it("shows nothing of itself or of a file written in it to the project's git (fails when the folder has no .gitignore of its own)", async () => {
    await ensureScratchDir(root);
    await writeFile(join(root, ".dms", "scratch", "translate.js"), "1\n");
    expect(status()).toBe("");
  });

  it("is safe to create again and keeps the files in it (fails when a second start rewrites or clears the folder)", async () => {
    await ensureScratchDir(root);
    await writeFile(join(root, ".dms", "scratch", "dict.js"), "kept\n");
    await ensureScratchDir(root);
    expect(
      await readFile(join(root, ".dms", "scratch", "dict.js"), "utf8"),
    ).toBe("kept\n");
    expect(status()).toBe("");
  });

  it("leaves the project's own .gitignore untouched (fails when the entry is appended to it)", async () => {
    await writeFile(join(root, ".gitignore"), "dist/\n");
    await ensureScratchDir(root);
    expect(await readFile(join(root, ".gitignore"), "utf8")).toBe("dist/\n");
  });

  it("warns and returns when the folder cannot be created (fails when a startup failure stops the sidecar)", async () => {
    await writeFile(join(root, ".dms"), "a file where the folder should go");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(ensureScratchDir(root)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
