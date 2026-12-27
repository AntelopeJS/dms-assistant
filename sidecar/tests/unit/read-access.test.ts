import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  isAutoAllowedRead as isItemAutoAllowedRead,
  resolveReadRoots,
} from "../../src/agent/read-access.js";
import { toolItemOfInput } from "../../src/providers/tool-items.js";
import { skillReadRoots } from "../../src/skills/resolve-sources.js";

/** Whether the call `toolName` makes with `input` reads unasked, as the provider would ask. */
function isAutoAllowedRead(
  toolName: string,
  input: Record<string, string>,
  roots: string[],
  cwd: string,
): boolean {
  return isItemAutoAllowedRead(toolItemOfInput(toolName, input), roots, cwd);
}

describe("isAutoAllowedRead", () => {
  const ROOTS = [resolve("/work/dms"), resolve("/work/dms/app")];
  const CWD = "/work/dms/app";

  it("allows a read-only tool whose path is inside a root", () => {
    expect(
      isAutoAllowedRead(
        "Read",
        { file_path: "/work/dms/app/page.vue" },
        ROOTS,
        CWD,
      ),
    ).toBe(true);
    expect(
      isAutoAllowedRead(
        "Read",
        { file_path: "/work/dms/modules/dms-assistant/src/x.ts" },
        ROOTS,
        CWD,
      ),
    ).toBe(true);
  });

  it("prompts (returns false) for reads outside every root", () => {
    expect(
      isAutoAllowedRead(
        "Read",
        { file_path: "/home/user/.aws/credentials" },
        ROOTS,
        CWD,
      ),
    ).toBe(false);
  });

  it("resolves relative paths against the project cwd", () => {
    expect(
      isAutoAllowedRead("Read", { file_path: "src/x.ts" }, ROOTS, CWD),
    ).toBe(true);
  });

  it("does not let `..` escape a root", () => {
    expect(
      isAutoAllowedRead("Read", { file_path: "../../etc/passwd" }, ROOTS, CWD),
    ).toBe(false);
  });

  it("treats a path-less Glob/Grep as in-scope (defaults to cwd)", () => {
    expect(isAutoAllowedRead("Glob", { pattern: "**/*.ts" }, ROOTS, CWD)).toBe(
      true,
    );
    expect(isAutoAllowedRead("Grep", {}, ROOTS, CWD)).toBe(true);
  });

  it("auto-allows only a search it can place inside a root and leaves every other one to the person", () => {
    const unplaced: [string, Record<string, string>][] = [
      ["Grep", { pattern: "PRIVATE KEY", path: "~/.ssh" }],
      ["Glob", { pattern: "*", path: "~" }],
      ["Grep", { pattern: "x", path: " /home/user/.aws" }],
      ["Grep", { pattern: "x", path: "/work/dms/app/.. /.." }],
      ["Glob", { pattern: "*", path: "/work/dms/ ../x" }],
      ["Glob", { pattern: "/home/user/.ssh/*" }],
      ["Glob", { pattern: "/work/dms/app/**/*.vue" }],
      ["Glob", { pattern: "/work/dms/x]/../../outside/*" }],
      ["Glob", { pattern: "/work/dms" }],
      ["Glob", { pattern: "/work/dms/.. /*" }],
      ["Glob", { pattern: "/work/dms/.. /x.txt" }],
      ["Glob", { pattern: "C:/**/*.pem" }],
      ["Glob", { pattern: "C:\\*" }],
      ["Glob", { pattern: "~/.ssh/*" }],
      ["Glob", { pattern: "../outside/*" }],
      ["Glob", { pattern: "src/../../*" }],
      ["Glob", { pattern: ".. /*" }],
    ];
    for (const [tool, input] of unplaced) {
      expect(
        isAutoAllowedRead(tool, input, ROOTS, CWD),
        JSON.stringify(input),
      ).toBe(false);
    }
    const placed: [string, Record<string, string>][] = [
      ["Glob", { pattern: "**/*.vue" }],
      ["Glob", { pattern: "pages/[id]/*.vue", path: "src" }],
      ["Glob", { pattern: "{a,b}/*.ts", path: "/work/dms/app" }],
      ["Grep", { pattern: "x", path: " src " }],
      ["Grep", { pattern: "x", path: "src/../lib" }],
    ];
    for (const [tool, input] of placed) {
      expect(
        isAutoAllowedRead(tool, input, ROOTS, CWD),
        JSON.stringify(input),
      ).toBe(true);
    }
  });

  it("never auto-allows mutating or non-read tools", () => {
    expect(
      isAutoAllowedRead(
        "Edit",
        { file_path: "/work/dms/app/page.vue" },
        ROOTS,
        CWD,
      ),
    ).toBe(false);
    expect(
      isAutoAllowedRead(
        "Write",
        { file_path: "/work/dms/app/page.vue" },
        ROOTS,
        CWD,
      ),
    ).toBe(false);
    expect(
      isAutoAllowedRead(
        "Bash",
        { command: "cat /work/dms/app/page.vue" },
        ROOTS,
        CWD,
      ),
    ).toBe(false);
  });
});

describe("isAutoAllowedRead through links", () => {
  let base: string;
  let project: string;

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), "dms-assistant-read-"));
    project = join(base, "project");
    await mkdir(join(project, "src"), { recursive: true });
    await mkdir(join(base, "outside"));
  });

  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it("asks when a link in a root leads out of every root, and not when it leads into one (fails a check of the path as written)", async () => {
    await symlink(join(base, "outside"), join(project, "out"));
    await symlink(join(project, "src"), join(project, "in"));
    await symlink(project, join(base, "alias"));
    const reads = (path: string, root = project) =>
      isAutoAllowedRead("Read", { file_path: path }, [root], root);
    expect(reads(join(project, "out", "notes.txt"))).toBe(false);
    expect(
      isAutoAllowedRead(
        "Grep",
        { pattern: "x", path: join(project, "out") },
        [project],
        project,
      ),
    ).toBe(false);
    expect(reads(join(project, "in", "a.ts"))).toBe(true);
    const alias = join(base, "alias");
    expect(reads(join(alias, "src", "a.ts"), alias)).toBe(true);
  });

  it("reads a machine-local skill whose folder is a link, and no other link beside it (fails roots that hold the skills folder alone)", async () => {
    const skills = join(base, "skills");
    const shared = join(base, "shared", "notes");
    await mkdir(shared, { recursive: true });
    await mkdir(skills);
    await writeFile(
      join(shared, "SKILL.md"),
      "---\nname: notes\ndescription: d\n---\nbody\n",
    );
    await symlink(shared, join(skills, "notes"));
    await symlink(join(base, "outside"), join(skills, "other"));
    const roots = resolveReadRoots(
      project,
      await skillReadRoots([{ module: "local", dir: skills }]),
    );
    const reads = (path: string) =>
      isAutoAllowedRead("Read", { file_path: path }, roots, project);
    expect(reads(join(skills, "notes", "SKILL.md"))).toBe(true);
    expect(reads(join(skills, "other", "a.txt"))).toBe(false);
  });
});

describe("resolveReadRoots", () => {
  it("includes the host project plus every supplied module root", () => {
    const roots = resolveReadRoots("/work/app", [
      "/work/modules/dms-assistant",
      "/work/modules/dms-base",
    ]);
    expect(roots).toContain(resolve("/work/app"));
    expect(roots).toContain(resolve("/work/modules/dms-assistant"));
    expect(roots).toContain(resolve("/work/modules/dms-base"));
  });

  it("dedupes and ignores blank module roots", () => {
    const roots = resolveReadRoots("/work/app", ["/work/app", ""]);
    expect(roots).toEqual([resolve("/work/app")]);
  });
});
