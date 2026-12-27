import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { ChangeSetActionError } from "../../src/checkpoints/checkpoints.js";
import { createShadowGit } from "../../src/checkpoints/shadow-git.js";
import {
  CAMILLE,
  DANA,
  idOf,
  meta,
  openProject,
  type Project,
  read,
  RETENTION_DAYS,
  turn,
} from "../helpers/checkpoint-project.js";

const MS_PER_DAY = 86_400_000;
const StoredChangeSets = z.looseObject({
  changeSets: z.array(z.looseObject({ createdAtMs: z.number() })),
});

function registerIsolationCases(getProject: () => Project): void {
  it("flags a change set whose turn overlapped another running one", async () => {
    const project = getProject();
    const one = project.checkpoints.beginTurn("conv-1");
    const two = project.checkpoints.beginTurn("conv-2");
    await one.ready();
    await two.ready();
    await writeFile(join(project.root, "a.ts"), "overlap\n");
    const record = await one.finish(meta("One"));
    await two.finish(meta("Two"));
    expect(record?.overlapped).toBe(true);
  });

  it("never touches the project's own repository", async () => {
    const project = getProject();
    const { root } = project;
    execFileSync("git", ["init", "--quiet"], { cwd: root });
    await turn(project, "Edit", async () => {
      await writeFile(join(root, "a.ts"), "changed\n");
    });
    const status = execFileSync("git", ["status", "--porcelain"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(status).toContain("?? a.ts");
    expect(
      execFileSync("git", ["rev-list", "--all"], {
        cwd: root,
        encoding: "utf8",
      }),
    ).toBe("");
  });

  it("prunes change sets older than the retention at start", async () => {
    const project = getProject();
    const { root } = project;
    const record = await turn(project, "Old", async () => {
      await writeFile(join(root, "a.ts"), "old\n");
    });
    await project.checkpoints.flush();
    const file = join(project.stateDir, "change-sets.json");
    const stored = StoredChangeSets.parse(
      JSON.parse(await readFile(file, "utf8")),
    );
    const expiredAtMs = Date.now() - (RETENTION_DAYS + 1) * MS_PER_DAY;
    await writeFile(
      file,
      JSON.stringify({
        ...stored,
        changeSets: stored.changeSets.map((changeSet, index) =>
          index === 0 ? { ...changeSet, createdAtMs: expiredAtMs } : changeSet,
        ),
      }),
    );
    const reopened = await openProject(root);
    expect(reopened.checkpoints.get(idOf(record))).toBeNull();
    expect(reopened.checkpoints.all()).toEqual([]);
    await reopened.checkpoints.flush();
  });
}

function registerConcurrentActionCases(getProject: () => Project): void {
  it("answers that a later set is already undone when its undo arrives right after an undo that took it along", async () => {
    const project = getProject();
    const { root } = project;
    const first = await turn(project, "First", async () => {
      await writeFile(join(root, "a.ts"), "one\ntwo\nthree\nA\n");
    });
    const second = await turn(project, "Second", async () => {
      await writeFile(join(root, "a.ts"), "one\ntwo\nthree\nA\nB\n");
    });
    const withLater = project.checkpoints.undo(idOf(first), () => true);
    const alone = project.checkpoints.undo(idOf(second), () => false);
    expect((await withLater).map((c) => c.number)).toEqual([2, 1]);
    await expect(alone).rejects.toThrow("Change set #2 is already undone.");
    expect(await read(root, "a.ts")).toBe("one\ntwo\nthree\n");
    expect(
      project.checkpoints.get(idOf(second))?.stateLog?.map((c) => c.state),
    ).toEqual(["undone"]);
  });

  it("answers that a set is already applied when a second redo of it arrives at once", async () => {
    const project = getProject();
    const { root } = project;
    const record = await turn(project, "Edit", async () => {
      await writeFile(join(root, "a.ts"), "changed\n");
    });
    const id = idOf(record);
    await project.checkpoints.undo(id, () => false);
    const once = project.checkpoints.redo(id);
    const twice = project.checkpoints.redo(id);
    expect(await once).toHaveLength(1);
    await expect(twice).rejects.toThrow("Change set #1 is already applied.");
    expect(project.checkpoints.get(id)?.stateLog?.map((c) => c.state)).toEqual([
      "undone",
      "applied",
    ]);
  });
}

function registerErasureCases(getProject: () => Project): void {
  it("erases a person from the record, its state log and the file, and keeps another's, in the record it already holds", async () => {
    const project = getProject();
    const { root } = project;
    const mine = await turn(project, "Mine", async () => {
      await writeFile(join(root, "a.ts"), "mine\n");
    });
    const hers = await turn(
      project,
      "Hers",
      async () => {
        await writeFile(join(root, "c.ts"), "hers\n");
      },
      DANA,
    );
    await project.checkpoints.undo(idOf(mine), () => false, CAMILLE);
    await project.checkpoints.undo(idOf(hers), () => false, DANA);
    await project.checkpoints.redo(idOf(hers), CAMILLE);
    const held = project.checkpoints.get(idOf(mine));

    const erased = await project.checkpoints.eraseActor({
      userId: CAMILLE.userId,
      email: "camille@acme.test",
    });
    await project.checkpoints.flush();

    expect(erased.sort()).toEqual([idOf(mine), idOf(hers)].sort());
    expect(project.checkpoints.get(idOf(mine))).toBe(held);
    const stored = await readFile(
      join(project.stateDir, "change-sets.json"),
      "utf8",
    );
    expect(stored).not.toContain(CAMILLE.userId);
    expect(stored).not.toContain(CAMILLE.name);
    expect(project.checkpoints.get(idOf(hers))).toMatchObject({
      askedBy: DANA.name,
      askedById: DANA.userId,
      state: "applied",
    });
    expect(project.checkpoints.get(idOf(hers))?.stateLog).toMatchObject([
      { state: "undone", by: DANA.name, byId: DANA.userId },
      { state: "applied" },
    ]);
    expect(
      project.checkpoints.get(idOf(hers))?.stateLog?.[1],
    ).not.toHaveProperty("by");
  });

  it("answers no ids and writes nothing when the person is in no change set", async () => {
    const project = getProject();
    const { root } = project;
    await turn(project, "Mine", async () => {
      await writeFile(join(root, "a.ts"), "mine\n");
    });
    await project.checkpoints.flush();
    const file = join(project.stateDir, "change-sets.json");
    const before = await readFile(file, "utf8");
    await rm(file);

    expect(
      await project.checkpoints.eraseActor({
        userId: DANA.userId,
        email: "dana@acme.test",
      }),
    ).toEqual([]);
    await project.checkpoints.flush();

    expect(existsSync(file)).toBe(false);
    expect(before).toContain(CAMILLE.userId);
  });

  it("erases the person from an undo that was already waiting on the lock (fails an erase that runs before the queued undo writes its actor)", async () => {
    const project = getProject();
    const { root } = project;
    const mine = await turn(project, "Mine", async () => {
      await writeFile(join(root, "a.ts"), "mine\n");
    });

    const undoing = project.checkpoints.undo(idOf(mine), () => false, CAMILLE);
    const erasing = project.checkpoints.eraseActor({
      userId: CAMILLE.userId,
      email: "camille@acme.test",
    });
    await Promise.all([undoing, erasing]);

    const record = project.checkpoints.get(idOf(mine));
    expect(record?.state).toBe("undone");
    expect(record).not.toHaveProperty("stateChangedBy");
    expect(record).not.toHaveProperty("askedBy");
    expect(record?.stateLog?.map((change) => change.state)).toEqual(["undone"]);
    expect(record?.stateLog?.[0]).not.toHaveProperty("by");
    expect(record?.stateLog?.[0]).not.toHaveProperty("byId");
  });
}

function registerErasureDuringTurnCases(getProject: () => Project): void {
  it.each([
    ["while the turn runs", 0],
    ["while its change set is being recorded", 1],
    ["once its change set is recorded", 2],
  ] as const)(
    "records no name or id of a person erased %s, and keeps another's (fails an erase that only reaches the change sets already recorded)",
    async (_when, moment) => {
      const { root, stateDir, checkpoints } = getProject();
      const running = checkpoints.beginTurn("conv-1");
      const other = checkpoints.beginTurn("conv-2");
      await Promise.all([running.ready(), other.ready()]);
      await writeFile(join(root, "a.ts"), "mine\n");
      const erase = () =>
        checkpoints.eraseActor({
          userId: CAMILLE.userId,
          email: "camille@acme.test",
        });
      if (moment === 0) await erase();
      const finishing = running.finish(meta("Mine"));
      if (moment === 1) await erase();
      const mine = await finishing;
      if (moment === 2) await erase();
      const hers = await other.finish(meta("Hers", DANA));
      await checkpoints.flush();

      expect(checkpoints.get(idOf(mine))).not.toHaveProperty("askedBy");
      expect(checkpoints.get(idOf(hers))).toMatchObject({
        askedBy: DANA.name,
        askedById: DANA.userId,
      });
      const stored = await readFile(join(stateDir, "change-sets.json"), "utf8");
      expect(stored).not.toContain(CAMILLE.userId);
      expect(stored).not.toContain(CAMILLE.name);
    },
  );
}

function registerLinkedFolderCases(getProject: () => Project): void {
  it("deletes an added link and leaves a file that a folder turned into a link leads to (fails an undo that deletes through the link)", async () => {
    const project = getProject();
    const { root } = project;
    const record = await turn(project, "Add", async () => {
      await mkdir(join(root, "x"));
      await writeFile(join(root, "x", "f"), "added\n");
      await symlink("a.ts", join(root, "link.ts"));
    });
    const outside = await mkdtemp(join(tmpdir(), "dms-assistant-outside-"));
    await writeFile(join(outside, "f"), "kept\n");
    await rm(join(root, "x"), { recursive: true });
    await symlink(outside, join(root, "x"));
    await project.checkpoints.undo(idOf(record), () => false);
    expect(await read(outside, "f")).toBe("kept\n");
    expect(existsSync(join(root, "link.ts"))).toBe(false);
    expect(await read(root, "a.ts")).toBe("one\ntwo\nthree\n");
    await rm(outside, { recursive: true });
  });
}

function registerGitOutputCases(getProject: () => Project): void {
  it.each(["index.lock", "config.lock"])(
    "records the turns of a sidecar started after a git that was killed left its %s (fails when the lock stays)",
    async (lock) => {
      const { root, stateDir } = getProject();
      await writeFile(join(stateDir, "checkpoints.git", lock), "");
      const restarted = await openProject(root);
      const record = await turn(restarted, "Edit", () =>
        writeFile(join(root, "a.ts"), "changed\n"),
      );
      expect(record?.files.map((file) => file.path)).toEqual(["a.ts"]);
      await restarted.checkpoints.flush();
    },
  );

  it("shows the diff of a text that says Binary files, and none for a binary file (fails when the words alone make a file binary)", async () => {
    const project = getProject();
    const record = await turn(project, "Edit", async () => {
      await writeFile(
        join(project.root, "a.ts"),
        "Binary files a and b differ\n",
      );
      await writeFile(join(project.root, "b.bin"), Buffer.from([1, 0, 2]));
    });
    const details = await project.checkpoints.fileDetails(idOf(record));
    expect(details.map(({ path, isBinary }) => [path, isBinary])).toEqual([
      ["a.ts", false],
      ["b.bin", true],
    ]);
  });

  it.each(["new", "made by an older version"])(
    "keeps Windows line ends through an undo when the project's .gitattributes normalizes them, in a shadow repository %s (fails when git converts the file on its way in)",
    async (repository) => {
      const { root, stateDir, checkpoints } = getProject();
      await writeFile(join(root, ".gitattributes"), "* text=auto\n");
      await writeFile(join(root, "crlf.txt"), "one\r\ntwo\r\n");
      if (repository !== "new") {
        const attributes = join(stateDir, "checkpoints.git/info/attributes");
        await rm(attributes, { force: true });
        await checkpoints.beginTurn("conv-1").ready();
      }
      const project = await openProject(root);
      const record = await turn(project, "Edit", () =>
        writeFile(join(root, "crlf.txt"), "one\r\nTWO\r\n"),
      );
      expect(record?.files).toMatchObject([
        { path: "crlf.txt", added: 1, removed: 1 },
      ]);
      await project.checkpoints.undo(idOf(record), () => false);
      expect(await read(root, "crlf.txt")).toBe("one\r\ntwo\r\n");
    },
  );

  it.skipIf(process.platform === "win32")(
    "records and undoes a file whose name holds a tab (fails when the name is cut there)",
    async () => {
      const project = getProject();
      const name = "tab\there.txt";
      await writeFile(join(project.root, name), "one\n");
      const record = await turn(project, "Edit", () =>
        writeFile(join(project.root, name), "two\n"),
      );
      expect(record?.files.map((file) => file.path)).toEqual([name]);
      await project.checkpoints.undo(idOf(record), () => false);
      expect(await read(project.root, name)).toBe("one\n");
    },
  );
}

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
});

describe("checkpoints", () => {
  let root: string;
  let project: Project;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "dms-assistant-checkpoints-"));
    await writeFile(join(root, "a.ts"), "one\ntwo\nthree\n");
    await writeFile(join(root, ".gitignore"), "ignored.log\n");
    await mkdir(join(root, "node_modules", "dep"), { recursive: true });
    await writeFile(join(root, "node_modules", "dep", "x.js"), "x");
    project = await openProject(root);
  });

  afterEach(async () => {
    await project.checkpoints.flush();
    await rm(root, { recursive: true, force: true });
  });

  it("is available when git is installed", () => {
    expect(project.checkpoints.isAvailable()).toBe(true);
  });

  it("records no file of a turn that only writes in the scratch folder, even without a .gitignore there (fails when the scratch folder is not among the shadow repository's excludes)", async () => {
    const record = await turn(project, "Scratch", async () => {
      await mkdir(join(root, ".dms", "scratch"), { recursive: true });
      await writeFile(join(root, ".dms", "scratch", "translate.js"), "1\n");
    });
    expect(record?.files ?? []).toEqual([]);
  });

  it("records what a turn changed, with line counts, and nothing else", async () => {
    const record = await turn(project, "Rename two", async () => {
      await writeFile(join(root, "a.ts"), "one\nTWO\nthree\n");
      await writeFile(join(root, "b.ts"), "new\n");
      await writeFile(join(root, "ignored.log"), "noise");
      await writeFile(join(root, "node_modules", "dep", "x.js"), "changed");
    });
    expect(record?.number).toBe(1);
    expect(record?.files).toEqual([
      { path: "a.ts", status: "modified", added: 1, removed: 1 },
      { path: "b.ts", status: "added", added: 1, removed: 0 },
    ]);
    expect(record).toMatchObject({
      added: 2,
      removed: 1,
      askedBy: "Camille",
      askedById: CAMILLE.userId,
      state: "applied",
    });
    expect(project.checkpoints.forConversation("conv-1")[0]).not.toHaveProperty(
      "askedById",
    );
    const details = await project.checkpoints.fileDetails(idOf(record));
    expect(details[0]?.hunks[0]?.lines).toContainEqual({
      kind: "add",
      text: "TWO",
      newLine: 2,
    });
  });

  it("records nothing for a turn that changed nothing", async () => {
    expect(await turn(project, "Read only", async () => {})).toBeNull();
  });

  it("undoes and redoes a change set, deleting the files it created", async () => {
    const record = await turn(project, "Edit", async () => {
      await writeFile(join(root, "a.ts"), "changed\n");
      await writeFile(join(root, "b.ts"), "new\n");
    });
    const id = idOf(record);
    const [undone] = await project.checkpoints.undo(id, () => false, DANA);
    expect(undone).toMatchObject({
      state: "undone",
      stateChangedBy: "Dana",
      stateChangedById: DANA.userId,
    });
    expect(await read(root, "a.ts")).toBe("one\ntwo\nthree\n");
    expect(existsSync(join(root, "b.ts"))).toBe(false);
    await expect(
      project.checkpoints.undo(id, () => false),
    ).rejects.toBeInstanceOf(ChangeSetActionError);
    await project.checkpoints.redo(id, CAMILLE);
    expect(await read(root, "a.ts")).toBe("changed\n");
    expect(await read(root, "b.ts")).toBe("new\n");
    expect(project.checkpoints.get(id)?.stateLog).toMatchObject([
      { state: "undone", by: "Dana", byId: DANA.userId },
      { state: "applied", by: "Camille", byId: CAMILLE.userId },
    ]);
    expect(project.checkpoints.forConversation("conv-1")[0]).not.toHaveProperty(
      "stateChangedById",
    );
  });

  it("lists later sets touching the same files as conflicts, and undoes them together", async () => {
    const first = await turn(project, "First", async () => {
      await writeFile(join(root, "a.ts"), "first\n");
    });
    const second = await turn(project, "Second", async () => {
      await writeFile(join(root, "a.ts"), "second\n");
    });
    await turn(project, "Unrelated", async () => {
      await writeFile(join(root, "c.ts"), "c\n");
    });
    const preview = await project.checkpoints.undoPreview(
      idOf(first),
      () => true,
    );
    expect(preview.conflicts).toEqual([
      { changeSetId: second?.id, number: 2, title: "Second", files: ["a.ts"] },
    ]);
    const undone = await project.checkpoints.undo(idOf(first), () => true);
    expect(undone.map((c) => c.number)).toEqual([2, 1]);
    expect(await read(root, "a.ts")).toBe("one\ntwo\nthree\n");
    expect(await read(root, "c.ts")).toBe("c\n");
  });

  registerLinkedFolderCases(() => project);
  registerIsolationCases(() => project);
  registerConcurrentActionCases(() => project);
  registerErasureCases(() => project);
  registerErasureDuringTurnCases(() => project);
  registerGitOutputCases(() => project);
});
