import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { idOf, openProject, turn } from "../helpers/checkpoint-project.js";

describe("the details of a change set", () => {
  it("shows each file its own changes (fails when a path git quotes shows none, when a changed line that reads like a file header starts another file, or when a file turned into a link loses its new half)", async () => {
    const root = await mkdtemp(join(tmpdir(), "dms-assistant-details-"));
    await writeFile(join(root, "a.ts"), "one\ntwo\nthree\n");
    const project = await openProject(root);
    const headerLike = "x\rdiff --git a/a.ts b/a.ts";
    const added: [string, string][] = [
      ["with space.ts", "space"],
      ["é.ts", "accent"],
      ["header.ts", headerLike],
    ];
    if (process.platform !== "win32") added.push(['quo"te.ts', "quote"]);
    const record = await turn(project, "Odd names", async () => {
      for (const [name, text] of added) {
        await writeFile(join(root, name), `${text}\n`);
      }
      await writeFile(join(root, "data.bin"), Buffer.from([1, 0, 2]));
      await rm(join(root, "a.ts"));
      await symlink("header.ts", join(root, "a.ts"));
    });
    const details = await project.checkpoints.fileDetails(idOf(record));
    const linesOf = (name: string) =>
      details
        .find((file) => file.path === name)
        ?.hunks.flatMap((hunk) => hunk.lines.map((line) => line.text));
    for (const [name, text] of added) expect(linesOf(name)).toEqual([text]);
    expect(linesOf("a.ts")).toEqual(["one", "two", "three", "header.ts"]);
    expect(details.filter((file) => file.isBinary).map((f) => f.path)).toEqual([
      "data.bin",
    ]);
    await project.checkpoints.flush();
    await rm(root, { recursive: true });
  });
});
