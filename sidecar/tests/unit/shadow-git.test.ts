import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createShadowGit } from "../../src/checkpoints/shadow-git.js";
import { read } from "../helpers/checkpoint-project.js";

describe("the shadow repository", () => {
  it("deletes no file through a folder replaced by a link since the snapshot (fails a write that trusts the snapshot's folders)", async () => {
    const root = await mkdtemp(join(tmpdir(), "dms-assistant-shadow-"));
    const outside = await mkdtemp(join(tmpdir(), "dms-assistant-outside-"));
    const git = createShadowGit({
      gitDir: join(root, "node_modules", "checkpoints.git"),
      workTree: root,
      extraExcludes: ["node_modules"],
    });
    await mkdir(join(root, "x"));
    await writeFile(join(root, "x", "f"), "added\n");
    await writeFile(join(root, "g"), "added\n");
    await writeFile(join(outside, "f"), "kept\n");
    await git.init();
    await git.snapshot();
    await rm(join(root, "x"), { recursive: true });
    await symlink(outside, join(root, "x"));
    await git.write(
      new Map([
        ["x/f", undefined],
        ["g", undefined],
      ]),
    );
    expect(await read(outside, "f")).toBe("kept\n");
    expect(existsSync(join(root, "g"))).toBe(false);
    await rm(root, { recursive: true });
    await rm(outside, { recursive: true });
  });

  it("lets go of the trees of every id it is given and of no other (fails when a tree already gone, or one git holds locked, stops the rest)", async () => {
    const root = await mkdtemp(join(tmpdir(), "dms-assistant-shadow-"));
    const gitDir = join(root, "node_modules", "checkpoints.git");
    const refsDir = join(gitDir, "refs", "dms-assistant");
    const git = createShadowGit({
      gitDir,
      workTree: root,
      extraExcludes: ["node_modules"],
    });
    await git.init();
    const tree = await git.snapshot();
    for (const id of ["gone", "locked", "last", "kept"]) {
      await git.keep(id, tree, tree);
    }
    await rm(join(refsDir, "gone", "before"));
    await writeFile(join(refsDir, "locked", "before.lock"), "");
    await git.drop(["gone", "locked", "last"]);
    const refs = execFileSync(
      "git",
      ["--git-dir", gitDir, "for-each-ref", "--format=%(refname)"],
      { encoding: "utf8" },
    );
    expect(refs.trim().split("\n")).toEqual([
      "refs/dms-assistant/kept/after",
      "refs/dms-assistant/kept/before",
      "refs/dms-assistant/locked/before",
    ]);
    await rm(root, { recursive: true });
  });
});
