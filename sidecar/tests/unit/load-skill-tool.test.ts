import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildLoadSkillTool } from "../../src/mcp/tools/load-skill.js";
import type { SkillCatalogItem } from "../../src/skills/build-catalog.js";

const SHELL_PLACEHOLDER = "[shell command execution disabled by policy]";
const OUTSIDE_TEXT = "text of a file outside the skill";
const SECRET_TEXT = "TOKEN=hunter2";

let root: string;
let skill: SkillCatalogItem;
let tool: ReturnType<typeof buildLoadSkillTool>;

async function put(relative: string, text: string): Promise<void> {
  const file = join(root, "dms-pages", relative);
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, text);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dms-assistant-load-skill-"));
  await writeFile(join(root, "outside.txt"), OUTSIDE_TEXT);
  await put(
    "SKILL.md",
    "---\nname: dms-pages\ndescription: Pages in code.\n---\nRun !`cat .env` first.\nThen !`ls`.\n",
  );
  await put("REFERENCE.md", "the reference");
  await put("sub/notes.md", "nested notes");
  await put(".env", SECRET_TEXT);
  await put(".env.local", SECRET_TEXT);
  await put(".env.example", "TOKEN=");
  await symlink("../outside.txt", join(root, "dms-pages", "leaves.txt"));
  await symlink(".env", join(root, "dms-pages", "to-secret.txt"));
  await symlink("REFERENCE.md", join(root, "dms-pages", "alias.md"));
  skill = {
    id: "antelopejs:dms-pages",
    name: "dms-pages",
    description: "Pages in code.",
    tags: [],
    provenance: "antelopejs",
    body: "Run !`cat .env` first.\nThen !`ls`.",
    dir: join(root, "dms-pages"),
  };
  tool = buildLoadSkillTool([skill]);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function textOf(result: Awaited<ReturnType<typeof tool.handler>>): string {
  return result.content.map((block) => block.text).join("\n");
}

describe("the load_skill tool", () => {
  it("returns the body with every inline shell line replaced by the policy text (fails a tool that serves the shell lines as written, which OpenCode-style agents run)", async () => {
    const result = await tool.handler({ name: "dms-pages", file: undefined });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain(
      `Run ${SHELL_PLACEHOLDER} first.\nThen ${SHELL_PLACEHOLDER}.`,
    );
    expect(textOf(result)).not.toContain("cat .env");
  });

  it("also replaces the shell lines when SKILL.md is asked for as a file (fails a tool that serves SKILL.md raw through `file`)", async () => {
    const result = await tool.handler({ name: "dms-pages", file: "SKILL.md" });
    expect(textOf(result)).toContain(SHELL_PLACEHOLDER);
    expect(textOf(result)).not.toContain("cat .env");
  });

  it("lists the files the skill carries, leaving out SKILL.md, secret files and links that leave the folder (fails a list that names SKILL.md, a .env file, or a link whose target it cannot serve)", async () => {
    const listing = textOf(
      await tool.handler({ name: "dms-pages", file: undefined }),
    );
    const listed = listing
      .split("\n")
      .filter((line) => line.startsWith("- "))
      .map((line) => line.slice(2));
    expect(listed).toEqual([
      ".env.example",
      "REFERENCE.md",
      "alias.md",
      "sub/notes.md",
    ]);
  });

  it("serves a file of the folder, nested ones and links within the folder included (fails a tool that refuses every `file`)", async () => {
    const reference = await tool.handler({
      name: "dms-pages",
      file: "REFERENCE.md",
    });
    const nested = await tool.handler({
      name: "dms-pages",
      file: "sub/notes.md",
    });
    const alias = await tool.handler({ name: "dms-pages", file: "alias.md" });
    expect(textOf(reference)).toBe("the reference");
    expect(textOf(nested)).toBe("nested notes");
    expect(textOf(alias)).toBe("the reference");
  });

  it.each([".env", ".env.local", "to-secret.txt"])(
    "refuses %s, a secret file or a link to one, inside the folder (fails a tool that serves whatever lies under the skill's folder)",
    async (file) => {
      const result = await tool.handler({ name: "dms-pages", file });
      expect(result.isError).toBe(true);
      expect(textOf(result)).not.toContain(SECRET_TEXT);
    },
  );

  it("refuses a link inside the folder to a file outside it (fails a tool that checks the path as written and not where the link leads)", async () => {
    const result = await tool.handler({
      name: "dms-pages",
      file: "leaves.txt",
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).not.toContain(OUTSIDE_TEXT);
  });

  it("refuses a path that climbs out of the folder, to a file that exists (fails a tool that joins the path without checking where it lands)", async () => {
    const result = await tool.handler({
      name: "dms-pages",
      file: "../outside.txt",
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).not.toContain(OUTSIDE_TEXT);
  });

  it("refuses an absolute path outside the folder (fails a tool that lets an absolute `file` replace the folder)", async () => {
    const result = await tool.handler({
      name: "dms-pages",
      file: join(root, "outside.txt"),
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).not.toContain(OUTSIDE_TEXT);
  });

  it("answers an unknown name with an error that lists the names it serves (fails a tool that answers an empty success, or an error that names nothing)", async () => {
    const other: SkillCatalogItem = {
      ...skill,
      id: "dms:dms-only",
      name: "dms-only",
    };
    const result = await buildLoadSkillTool([skill, other]).handler({
      name: "nope",
      file: undefined,
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("dms-pages, dms-only");
  });
});
