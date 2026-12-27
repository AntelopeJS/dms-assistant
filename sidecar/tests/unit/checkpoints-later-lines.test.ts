import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CAMILLE,
  idOf,
  openProject,
  type Project,
  read,
  turn,
} from "../helpers/checkpoint-project.js";

const LINES = ["one", "two", "three", "four", "five", "six"];
const text = (...lines: string[]) => lines.map((line) => `${line}\n`).join("");
const alone = () => false;

let project: Project;
const file = (name: string) => join(project.root, name);
const put = (name: string, ...lines: string[]) =>
  writeFile(file(name), text(...lines));

beforeEach(async () => {
  const root = await mkdtemp(join(tmpdir(), "dms-assistant-later-lines-"));
  await writeFile(join(root, "a.ts"), text(...LINES));
  project = await openProject(root);
});

afterEach(async () => {
  await project.checkpoints.flush();
  await rm(project.root, { recursive: true, force: true });
});

describe("lines written after a change set", () => {
  it("keeps the lines a later set and a person added elsewhere in the file when one set is undone alone (fails an undo that puts the whole file back)", async () => {
    const first = await turn(project, "First", () =>
      put("a.ts", "ONE", "two", "three", "four", "five", "six"),
    );
    await turn(project, "Second", () =>
      put("a.ts", "ONE", "two", "three", "later", "four", "five", "six"),
    );
    const edited = text("ONE", "two", "three", "later", "four", "five", "six");
    await writeFile(file("a.ts"), `${edited}by hand\n`);
    const preview = await project.checkpoints.undoPreview(idOf(first), alone);
    expect(preview.overlaps).toEqual({ alone: [], withLater: [] });
    await project.checkpoints.undo(idOf(first), alone);
    expect(await read(project.root, "a.ts")).toBe(
      text("one", "two", "three", "later", "four", "five", "six", "by hand"),
    );
    expect(project.checkpoints.all().map((set) => set.state)).toEqual([
      "undone",
      "applied",
    ]);
  });

  it("keeps a line a later set added right after the undone one (fails a merge that takes neighbours for an overlap)", async () => {
    const first = await turn(project, "First", () =>
      put("a.ts", ...LINES, "A"),
    );
    await turn(project, "Second", () => put("a.ts", ...LINES, "A", "B"));
    await project.checkpoints.undo(idOf(first), alone);
    expect(await read(project.root, "a.ts")).toBe(text(...LINES, "B"));
  });

  it("keeps the bytes of a file that is not UTF-8 (fails a merge that decodes the file as UTF-8)", async () => {
    const accent = Buffer.from([0xe9, 0x0a]);
    const tail = Buffer.from(text("two", "three", "four"));
    await writeFile(file("a.ts"), Buffer.concat([accent, tail]));
    const first = await turn(project, "First", () =>
      writeFile(
        file("a.ts"),
        Buffer.concat([accent, tail, Buffer.from("A\n")]),
      ),
    );
    await writeFile(
      file("a.ts"),
      Buffer.concat([Buffer.from("top\n"), accent, tail, Buffer.from("A\n")]),
    );
    await project.checkpoints.undo(idOf(first), alone);
    expect(await readFile(file("a.ts"))).toEqual(
      Buffer.concat([Buffer.from("top\n"), accent, tail]),
    );
  });

  it("names the files whose later lines overlap, changes nothing until the undo may drop them, then drops only those (fails an undo that loses them in silence)", async () => {
    const first = await turn(project, "First", async () => {
      await put("a.ts", "ONE", "two", "three", "four", "five", "six");
      await put("b.ts", "new");
    });
    const changed = ["mine", "two", "three", "four", "five", "six", "end"];
    await put("a.ts", ...changed);
    const id = idOf(first);
    const preview = await project.checkpoints.undoPreview(id, alone);
    expect(preview.overlaps).toEqual({ alone: ["a.ts"], withLater: ["a.ts"] });
    await expect(project.checkpoints.undo(id, alone)).rejects.toThrow(
      "Later changes overlap change set #1 in a.ts. Nothing was undone.",
    );
    expect(await read(project.root, "a.ts")).toBe(text(...changed));
    expect(await read(project.root, "b.ts")).toBe(text("new"));
    expect(project.checkpoints.get(id)?.state).toBe("applied");
    await project.checkpoints.undo(id, alone, CAMILLE, true);
    expect(await read(project.root, "a.ts")).toBe(text(...LINES, "end"));
    expect(existsSync(file("b.ts"))).toBe(false);
  });

  it("tells the overlaps of the set alone from those left once the later sets are undone too (fails a preview that looks at one choice only)", async () => {
    const first = await turn(project, "First", () =>
      put("a.ts", "ONE", "two", "three", "four", "five", "six"),
    );
    await turn(project, "Second", () =>
      put("a.ts", "UN", "two", "three", "four", "five", "six"),
    );
    await put("a.ts", "UN", "two", "three", "four", "five", "six", "by hand");
    const id = idOf(first);
    const preview = await project.checkpoints.undoPreview(id, () => true);
    expect(preview.overlaps).toEqual({ alone: ["a.ts"], withLater: [] });
    await project.checkpoints.undo(id, () => true);
    expect(await read(project.root, "a.ts")).toBe(text(...LINES, "by hand"));
  });

  it("keeps the later lines when the set is redone, and refuses a redo they overlap (fails a redo that puts the whole file back)", async () => {
    const first = await turn(project, "First", () =>
      put("a.ts", "ONE", "two", "three", "four", "five", "six"),
    );
    const id = idOf(first);
    await put("a.ts", "ONE", "two", "three", "four", "five", "six", "later");
    await project.checkpoints.undo(id, alone);
    await project.checkpoints.redo(id);
    expect(await read(project.root, "a.ts")).toBe(
      text("ONE", "two", "three", "four", "five", "six", "later"),
    );
    await project.checkpoints.undo(id, alone);
    await put("a.ts", "mine", "two", "three", "four", "five", "six");
    await expect(project.checkpoints.redo(id)).rejects.toThrow(
      "Later changes overlap change set #1 in a.ts. Nothing was redone.",
    );
    expect(await read(project.root, "a.ts")).toBe(
      text("mine", "two", "three", "four", "five", "six"),
    );
    expect(project.checkpoints.get(id)?.state).toBe("undone");
  });
});

describe("whole files changed after a change set", () => {
  it("asks before it deletes a file the set created and someone added to since (fails an undo that deletes it in silence)", async () => {
    const first = await turn(project, "Create", () => put("b.ts", "new"));
    await put("b.ts", "new", "later");
    const id = idOf(first);
    await expect(project.checkpoints.undo(id, alone)).rejects.toThrow("b.ts");
    expect(await read(project.root, "b.ts")).toBe(text("new", "later"));
    await project.checkpoints.undo(id, alone, CAMILLE, true);
    expect(existsSync(file("b.ts"))).toBe(false);
  });

  it("asks before it replaces a file the set deleted and someone wrote again (fails an undo that overwrites the new file)", async () => {
    const first = await turn(project, "Delete", () => rm(file("a.ts")));
    await put("a.ts", "rewritten");
    const id = idOf(first);
    await expect(project.checkpoints.undo(id, alone)).rejects.toThrow("a.ts");
    expect(await read(project.root, "a.ts")).toBe(text("rewritten"));
    await project.checkpoints.undo(id, alone, CAMILLE, true);
    expect(await read(project.root, "a.ts")).toBe(text(...LINES));
  });

  it("asks before it brings back a file deleted since the set changed it (fails an undo that undoes the later deletion in silence)", async () => {
    const first = await turn(project, "Edit", () => put("a.ts", ...LINES, "A"));
    await turn(project, "Delete", () => rm(file("a.ts")));
    await expect(project.checkpoints.undo(idOf(first), alone)).rejects.toThrow(
      "a.ts",
    );
    expect(existsSync(file("a.ts"))).toBe(false);
  });

  it("adds no line end to a file that has none (fails a merge that keeps the one git writes before a conflict marker)", async () => {
    await writeFile(file("a.ts"), "one\ntwo");
    const first = await turn(project, "First", () =>
      writeFile(file("a.ts"), "one\ntwo\nA"),
    );
    await writeFile(file("a.ts"), "one\ntwo\nA\nB");
    await project.checkpoints.undo(idOf(first), alone);
    expect(await read(project.root, "a.ts")).toBe("one\ntwo\nB");
  });

  it("moves a renamed binary file back with its later content (fails an undo that asks to drop it although the set only renamed it)", async () => {
    const bytes = (last: number) => Buffer.from([0, 1, 2, last]);
    await writeFile(file("logo.png"), bytes(3));
    const first = await turn(project, "Rename", async () => {
      await rm(file("logo.png"));
      await writeFile(file("mark.png"), bytes(3));
    });
    await writeFile(file("mark.png"), bytes(4));
    await project.checkpoints.undo(idOf(first), alone);
    expect(await readFile(file("logo.png"))).toEqual(bytes(4));
    expect(existsSync(file("mark.png"))).toBe(false);
  });

  it("puts a renamed file back under its old name with the lines added since (fails an undo that drops them with the new name)", async () => {
    const first = await turn(project, "Rename", async () => {
      await rm(file("a.ts"));
      await put("b.ts", ...LINES);
    });
    await turn(project, "Later", () => put("b.ts", ...LINES, "later"));
    await project.checkpoints.undo(idOf(first), alone);
    expect(await read(project.root, "a.ts")).toBe(text(...LINES, "later"));
    expect(existsSync(file("b.ts"))).toBe(false);
  });

  it("asks before it replaces a binary file changed since (fails an undo that merges it as text or replaces it in silence)", async () => {
    const bytes = (last: number) => Buffer.from([0, 1, 2, last]);
    await writeFile(file("logo.png"), bytes(3));
    const first = await turn(project, "Logo", () =>
      writeFile(file("logo.png"), bytes(4)),
    );
    await writeFile(file("logo.png"), bytes(5));
    const id = idOf(first);
    await expect(project.checkpoints.undo(id, alone)).rejects.toThrow(
      "logo.png",
    );
    expect(await readFile(file("logo.png"))).toEqual(bytes(5));
    await project.checkpoints.undo(id, alone, CAMILLE, true);
    expect(await readFile(file("logo.png"))).toEqual(bytes(3));
  });

  it("puts back a file the set turned into a folder (fails an undo that writes the file before the folder's own is gone)", async () => {
    const first = await turn(project, "Folder", async () => {
      await rm(file("a.ts"));
      await mkdir(file("a.ts"));
      await put("a.ts/index.ts", "new");
    });
    await project.checkpoints.undo(idOf(first), alone);
    expect(await read(project.root, "a.ts")).toBe(text(...LINES));
    await project.checkpoints.redo(idOf(first));
    expect(await read(project.root, "a.ts/index.ts")).toBe(text("new"));
  });
});
