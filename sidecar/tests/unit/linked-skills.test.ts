import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildSkillCatalog } from "../../src/skills/build-catalog.js";
import { ensurePluginWrapper } from "../../src/skills/plugin-wrapper.js";
import { writeSkill } from "../helpers/skill-folders.js";

let base: string;
let skills: string;

/**
 * A package whose skills folder holds a skill of its own, a link to that one,
 * and links that lead outside: one to a folder, one to a SKILL.md.
 */
async function writePackage(): Promise<void> {
  base = await mkdtemp(join(tmpdir(), "dms-assistant-linked-skills-"));
  skills = join(base, "package", "skills");
  await writeSkill(join(skills, "own"), "own");
  await symlink(join(skills, "own"), join(skills, "alias"), "dir");
  await writeSkill(join(base, "elsewhere", "folder"), "linked-folder");
  await symlink(
    join(base, "elsewhere", "folder"),
    join(skills, "folder"),
    "dir",
  );
  await writeSkill(join(base, "elsewhere", "file"), "linked-file");
  await mkdir(join(skills, "file"));
  await symlink(
    join(base, "elsewhere", "file", "SKILL.md"),
    join(skills, "file", "SKILL.md"),
  );
}

beforeEach(writePackage);

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

async function catalogNames(module: string, dir: string): Promise<string[]> {
  const { items } = await buildSkillCatalog([{ module, dir }]);
  return items.map((item) => item.name).sort();
}

describe("a package's skills that link outside its skills folder", () => {
  it("stay out of the catalog, by their folder or by their SKILL.md (fails a scan that follows every link)", async () => {
    expect(await catalogNames("package", skills)).toEqual(["own"]);
  });

  it("do not cost the package its own skills when the package itself is reached through a link, as pnpm installs it (fails a check against the path as given)", async () => {
    await symlink(join(base, "package"), join(base, "installed"), "dir");
    expect(
      await catalogNames("package", join(base, "installed", "skills")),
    ).toEqual(["own"]);
  });

  it("are loaded from the machine-local folder, whose links are the user's (fails a check on every source)", async () => {
    expect(await catalogNames("local", skills)).toEqual([
      "linked-file",
      "linked-folder",
      "own",
    ]);
  });

  it("stay out of the plugin folder Claude Code gets, where typing a skill's name runs it whatever the allowlist holds (fails a filter of the allowlist alone)", async () => {
    const source = { module: "package", dir: skills };
    const plugins = join(base, "plugins");
    await ensurePluginWrapper(source, plugins);
    const { pluginPath } = await ensurePluginWrapper(source, plugins);
    const read = (name: string) =>
      readFile(join(pluginPath, "skills", name, "SKILL.md"), "utf8");
    expect(await read("own")).toContain("body of own");
    expect(await read("alias")).toContain("body of own");
    await expect(read("folder")).rejects.toThrow("ENOENT");
    await expect(read("file")).rejects.toThrow("ENOENT");
    expect(
      await readFile(join(skills, "folder", "SKILL.md"), "utf8"),
    ).toContain("body of linked-folder");
  });
});
