import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { machineConfigDir } from "../../src/state/machine-config-dir.js";
import { pathsNaming } from "../helpers/windows-names.js";
import { describeRequest } from "../../src/agent/permission-preview.js";
import { createPermissionRuleStore } from "../../src/agent/permission-rules.js";
import type { JsonValue } from "../../src/protocol/json.js";
import { toolItemOfInput } from "../../src/providers/tool-items.js";

const CONVERSATION_ID = "conv-preview";

function registerRuleMatchCases(getRoot: () => string): void {
  it("matches file and directory rules on every file an edit touches", () => {
    const root = getRoot();
    const rules = createPermissionRuleStore();
    rules.add(CONVERSATION_ID, { kind: "directory", value: "src" }, root);
    const subject = (toolName: string, args: JsonValue) => ({
      item: toolItemOfInput(toolName, args),
      hostProjectRoot: root,
    });
    const patch = (...paths: string[]) => ({
      changes: paths.map((path) => ({ path, kind: "update", diff: "" })),
    });
    expect(
      rules.matches(
        CONVERSATION_ID,
        subject("Edit", { file_path: join(root, "src/a/b.ts") }),
      ),
    ).toBe(true);
    expect(
      rules.matches(
        CONVERSATION_ID,
        subject("Edit", { file_path: join(root, "srcx/b.ts") }),
      ),
    ).toBe(false);
    expect(
      rules.matches(
        CONVERSATION_ID,
        subject(
          "fileChange",
          patch(join(root, "src/a.ts"), join(root, "lib/b.ts")),
        ),
      ),
    ).toBe(false);
    expect(
      rules.matches(CONVERSATION_ID, subject("Bash", { command: "ls" })),
    ).toBe(false);
    rules.add(CONVERSATION_ID, { kind: "file", value: "lib/b.ts" }, root);
    expect(
      rules.matches(
        CONVERSATION_ID,
        subject(
          "fileChange",
          patch(join(root, "src/a.ts"), join(root, "lib/b.ts")),
        ),
      ),
    ).toBe(true);
  });
}

function registerLinkedRuleCases(getRoot: () => string): void {
  const edits = (root: string, path: string) => ({
    item: toolItemOfInput("Edit", { file_path: join(root, path) }),
    hostProjectRoot: root,
  });

  it("does not let a rule cover an edit whose link leaves the allowed folder (fails a rule that compares the paths as written)", async () => {
    const root = getRoot();
    await mkdir(join(root, "src"));
    await mkdir(join(root, "lib"));
    await symlink(join(root, "lib"), join(root, "src", "out"));
    await symlink("../lib/new.ts", join(root, "src", "dangling.ts"));
    await symlink(join(root, "src"), join(root, "alias"));
    const rules = createPermissionRuleStore();
    rules.add(CONVERSATION_ID, { kind: "directory", value: "src" }, root);
    const isCovered = (path: string) =>
      rules.matches(CONVERSATION_ID, edits(root, path));
    expect(isCovered("src/out/a.ts")).toBe(false);
    expect(isCovered("src/dangling.ts")).toBe(false);
    expect(isCovered("src/a.ts")).toBe(true);
    expect(isCovered("alias/a.ts")).toBe(true);
  });

  it("keeps a rule on the place it named when it was allowed (fails a rule whose own path is followed at each edit)", async () => {
    const root = getRoot();
    await mkdir(join(root, "real"));
    await mkdir(join(root, "elsewhere"));
    await symlink(join(root, "real"), join(root, "linked"));
    const rules = createPermissionRuleStore();
    rules.add(CONVERSATION_ID, { kind: "directory", value: "linked" }, root);
    rules.add(CONVERSATION_ID, { kind: "file", value: "linked/f.ts" }, root);
    const subject = edits(root, "linked/f.ts");
    expect(rules.matches(CONVERSATION_ID, subject)).toBe(true);
    await rm(join(root, "linked"));
    await symlink(join(root, "elsewhere"), join(root, "linked"));
    expect(rules.matches(CONVERSATION_ID, subject)).toBe(false);
  });
}

function registerLineEndCases(getRoot: () => string): void {
  it("diffs an Edit of a file with Windows line ends at its real lines (fails a search for the agent's line feeds alone)", async () => {
    const root = getRoot();
    const path = join(root, "windows.ts");
    await writeFile(path, "const a = 1;\r\nconst b = 2;\r\nconst c = 3;\r\n");
    const args = {
      file_path: path,
      old_string: "const b = 2;\nconst c = 3;",
      new_string: "const b = 2;\nconst c = 30;",
    };
    const { preview } = await describeRequest({
      item: toolItemOfInput("Edit", args),
      args,
      hostProjectRoot: root,
      alwaysAskDependencies: true,
      alwaysAskBlockRemoval: true,
    });
    expect(preview).toMatchObject({ added: 1, removed: 1 });
    const lines = preview.type === "diff" ? preview.hunks[0]?.lines : [];
    expect(lines).toContainEqual({
      kind: "add",
      text: "const c = 30;",
      newLine: 3,
    });
  });
}

type DescribeCall = (
  toolName: string,
  args: JsonValue,
) => ReturnType<typeof describeRequest>;

function registerCardCases(describeCall: DescribeCall): void {
  it("shows the folder a command says it runs in (fails a card that always shows the project)", async () => {
    const args = { command: "ls", cwd: "/srv/elsewhere" };
    expect((await describeCall("commandExecution", args)).preview).toEqual({
      type: "command",
      ...args,
    });
  });

  it("lists every change of a patch over several files, and a move's destination (fails a card that shows the first file)", async () => {
    const kept = { path: "page.ts", kind: "update", diff: "" };
    const patches = [
      { changes: [kept, { path: "gone.ts", kind: "delete", diff: "" }] },
      { changes: [{ ...kept, move_path: "../elsewhere.ts" }] },
    ];
    const previews = await Promise.all(
      patches.map((patch) => describeCall("fileChange", patch)),
    );
    expect(previews.map(({ preview }) => preview)).toEqual(
      patches.map((args) => ({ type: "generic", args })),
    );
  });
}

describe("permission previews and rules", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "dms-assistant-preview-"));
    await writeFile(
      join(root, "page.ts"),
      "const a = 1;\nconst b = 2;\nconst c = 3;\n",
    );
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const describeCall = (toolName: string, args: JsonValue) =>
    describeRequest({
      item: toolItemOfInput(toolName, args),
      args,
      hostProjectRoot: root,
      alwaysAskDependencies: true,
      alwaysAskBlockRemoval: true,
    });

  it("diffs an Edit against the file on disk, with real line numbers", async () => {
    const description = await describeCall("Edit", {
      file_path: join(root, "page.ts"),
      old_string: "const b = 2;",
      new_string: "const b = 20;",
    });
    expect(description.preview).toMatchObject({
      type: "diff",
      relativePath: "page.ts",
      isNewFile: false,
      added: 1,
      removed: 1,
    });
    const lines =
      description.preview.type === "diff"
        ? description.preview.hunks[0]?.lines
        : [];
    expect(lines).toContainEqual({
      kind: "add",
      text: "const b = 20;",
      newLine: 2,
    });
    expect(description.ruleOptions).toEqual([
      { kind: "file", value: "page.ts" },
      { kind: "directory", value: "." },
    ]);
  });

  it("applies MultiEdit steps in order", async () => {
    const description = await describeCall("MultiEdit", {
      file_path: "page.ts",
      edits: [
        { old_string: "const a = 1;", new_string: "const a = 10;" },
        { old_string: "const c = 3;", new_string: "const c = 30;" },
      ],
    });
    expect(description.preview).toMatchObject({ added: 2, removed: 2 });
  });

  it("marks a Write to a missing file as new", async () => {
    const description = await describeCall("Write", {
      file_path: join(root, "src", "new.ts"),
      content: "x\n",
    });
    expect(description.preview).toMatchObject({
      isNewFile: true,
      relativePath: "src/new.ts",
      added: 1,
    });
  });

  it("always asks before an edit of a dependency, git hook or project config file, with no rule to keep", async () => {
    const edits = [
      join(root, "package.json"),
      join(root, "antelope.config.ts"),
      join(root, "antelope.mongodb.json"),
      join(root, "antelope.@antelopejs", "dms.json"),
      join(root, ".antelope", "build", "build.json"),
      join(root, ".git"),
      join(root, ".git", "hooks", "pre-commit"),
      join(root, ".git", "modules", "sub", "hooks", "pre-commit"),
      join(root, ".git", "modules", "sub", "config"),
      join(root, ".git", "worktrees", "w", "config.worktree"),
      join(root, "vendor", "x", ".git", "hooks", "h"),
      join(root, "src", "..", ".git", "modules", "sub", "hooks", "pre-commit"),
      join(root, ".husky", "pre-commit"),
      join(root, "lefthook.yml"),
    ];
    const descriptions = await Promise.all(
      edits.map((file_path) =>
        describeCall("Write", { file_path, content: "" }),
      ),
    );
    expect(
      descriptions.map((d) => ({
        alwaysAsk: d.alwaysAsk,
        rules: d.ruleOptions,
      })),
    ).toEqual(edits.map(() => ({ alwaysAsk: true, rules: [] })));
  });

  it("offers a domain rule for a fetch and none for a search", async () => {
    expect(
      (await describeCall("WebFetch", { url: "https://docs.example.com/a" }))
        .ruleOptions,
    ).toEqual([{ kind: "domain", value: "docs.example.com" }]);
    const search = await describeCall("WebSearch", { query: "x" });
    expect(search).toMatchObject({ kind: "web", ruleOptions: [] });
  });

  registerCardCases(describeCall);
  registerRuleMatchCases(() => root);
  registerLinkedRuleCases(() => root);
  registerLineEndCases(() => root);
});

describe("files a package manager runs", () => {
  const root = join(tmpdir(), "dms-assistant-preview-absent-project");

  const describeWrite = (filePath: string) =>
    describeRequest({
      item: toolItemOfInput("Write", { file_path: filePath }),
      args: { file_path: filePath },
      hostProjectRoot: root,
      alwaysAskDependencies: true,
      alwaysAskBlockRemoval: true,
    });

  it("asks before an edit of each file a package manager runs, and not of a file beside one or of another tool's cache (fails a list of base names, or a match on one folder name)", async () => {
    const asks = async (file: string): Promise<boolean> =>
      (await describeWrite(join(root, file))).alwaysAsk;
    const run = [
      ".pnp.cjs",
      ".pnp.loader.mjs",
      ".pnpmfile.mjs",
      ".yarn/releases/yarn-4.9.1.cjs",
      "apps/a/.Yarn/Plugins/@yarnpkg/plugin-x.cjs",
    ];
    const ordinary = [
      ".yarn/notes.md",
      "src/releases/yarn.ts",
      "node_modules/.cache/other/settings.json",
      "src/dms-assistant/settings.json",
    ];
    expect(await Promise.all(run.map(asks))).toEqual(run.map(() => true));
    expect(await Promise.all(ordinary.map(asks))).toEqual(
      ordinary.map(() => false),
    );
  });
});

describe("a Codex patch's approval card", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "dms-assistant-preview-codex-"));
    await writeFile(
      join(root, "page.ts"),
      "const a = 1;\nconst b = 2;\nconst c = 3;\n",
    );
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const describeCall = (toolName: string, args: JsonValue) =>
    describeRequest({
      item: toolItemOfInput(toolName, args),
      args,
      hostProjectRoot: root,
      alwaysAskDependencies: true,
      alwaysAskBlockRemoval: true,
    });

  it("reads a Codex patch from its own diff", async () => {
    const description = await describeCall("fileChange", {
      changes: [
        {
          path: join(root, "page.ts"),
          kind: "update",
          diff: "@@ -2 +2 @@\n-const b = 2;\n+const b = 3;\n",
        },
      ],
    });
    expect(description.preview).toMatchObject({ added: 1, removed: 1 });
  });

  it("shows a Codex patch that adds a file as new even when the file exists, and one that deletes a file as its removal (fails a card that reads every patch as an update)", async () => {
    const added = await describeCall("fileChange", {
      changes: [{ path: join(root, "page.ts"), kind: "add", diff: "a\nb\n" }],
    });
    const deleted = await describeCall("fileChange", {
      changes: [{ path: join(root, "page.ts"), kind: "delete", diff: "" }],
    });
    expect(added.preview).toMatchObject({ isNewFile: true, added: 2 });
    expect(deleted.preview).toMatchObject({
      isNewFile: false,
      added: 0,
      removed: 3,
    });
  });

  it("offers a rule for the files of a Codex patch only when it keeps to one directory, a rename's destination included, and always asks when a file of it is a config file (fails an approval that reads only the first file)", async () => {
    const patch = (...changes: Array<{ path: string; move_path?: string }>) =>
      describeCall("fileChange", {
        changes: changes.map((change) => ({
          ...change,
          kind: "update",
          diff: "",
        })),
      });
    const two = await patch(
      { path: join(root, "src/a.ts") },
      { path: join(root, "src/b.ts") },
    );
    const moved = await patch({
      path: join(root, "src/a.ts"),
      move_path: join(root, "lib/a.ts"),
    });
    const config = await patch(
      { path: join(root, "src/a.ts") },
      { path: join(root, "antelope.config.ts") },
    );
    expect(two.ruleOptions).toEqual([{ kind: "directory", value: "src" }]);
    expect(moved.ruleOptions).toEqual([]);
    expect([config.alwaysAsk, config.ruleOptions]).toEqual([true, []]);
  });
});

describe("a deletion's approval card", () => {
  const describeDeletion = (toolName: string, args: JsonValue) =>
    describeRequest({
      item: toolItemOfInput(toolName, args),
      args,
      hostProjectRoot: "/srv/app",
      alwaysAskDependencies: true,
      alwaysAskBlockRemoval: true,
    });

  it("describes a deletion from the call's own arguments, a table's rows going unless the call keeps them (fails a card blind to keepData)", async () => {
    const DELETE_TABLE = "mcp__dms__builder_delete_resource";
    const previews = await Promise.all([
      describeDeletion(DELETE_TABLE, { ref: "orders" }),
      describeDeletion(DELETE_TABLE, { ref: "orders", keepData: true }),
      describeDeletion("mcp__dms__builder_delete_page", { pageRef: "/about" }),
    ]);
    expect(previews.map((d) => [d.kind, d.ruleOptions, d.preview])).toEqual([
      [
        "destructive",
        [],
        {
          type: "destructive",
          operation: "builder_delete_resource",
          target: "orders",
          consequence: "deletes_data",
          confirmText: "orders",
        },
      ],
      [
        "destructive",
        [],
        {
          type: "destructive",
          operation: "builder_delete_resource",
          target: "orders",
          consequence: "removes_code",
        },
      ],
      [
        "destructive",
        [],
        {
          type: "destructive",
          operation: "builder_delete_page",
          target: "/about",
          consequence: "removes_code",
        },
      ],
    ]);
  });
});

describe("files that always ask reached through a link", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "dms-assistant-preview-link-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("always asks before an edit through a link onto a git hook or a dependency file (fails a check of the link's own name)", async () => {
    await mkdir(join(root, ".git", "hooks"), { recursive: true });
    await mkdir(join(root, "docs"));
    await symlink("../.git/hooks/post-checkout", join(root, "docs", "a.md"));
    await symlink("../.git", join(root, "docs", "repo"));
    await symlink("../package.json", join(root, "docs", "b.md"));
    await symlink("../notes.md", join(root, "docs", "c.md"));
    const asks = async (path: string) => {
      const args = { file_path: join(root, path), content: "" };
      const { alwaysAsk } = await describeRequest({
        item: toolItemOfInput("Write", args),
        args,
        hostProjectRoot: root,
        alwaysAskDependencies: true,
        alwaysAskBlockRemoval: true,
      });
      return alwaysAsk;
    };
    expect(await asks("docs/a.md")).toBe(true);
    expect(await asks("docs/repo/config")).toBe(true);
    expect(await asks("docs/b.md")).toBe(true);
    expect(await asks("docs/c.md")).toBe(false);
  });

  it("always asks before an edit of the assistant's own settings, by name or through a link, and offers no rule (fails a check of the project configuration alone, or of the name alone)", async () => {
    const folder = join(root, "node_modules", ".cache", "dms-assistant");
    await mkdir(folder, { recursive: true });
    await mkdir(join(root, "docs"));
    await symlink(join(folder, "settings.json"), join(root, "docs", "a.json"));
    await symlink(folder, join(root, "docs", "cache"));
    const edits = [
      join(folder, "settings.json"),
      join(root, "docs", "a.json"),
      join(root, "docs", "cache", "state.json"),
      ...pathsNaming(join(machineConfigDir(), "acp-homes", "a.json")),
    ];
    const descriptions = await Promise.all(
      edits.map((file_path) =>
        describeRequest({
          item: toolItemOfInput("Write", { file_path, content: "" }),
          args: { file_path, content: "" },
          hostProjectRoot: root,
          alwaysAskDependencies: false,
          alwaysAskBlockRemoval: false,
        }),
      ),
    );
    expect(
      descriptions.map((d) => ({ asks: d.alwaysAsk, rules: d.ruleOptions })),
    ).toEqual(edits.map(() => ({ asks: true, rules: [] })));
  });

  it("always asks before an edit through a link onto a project config file", async () => {
    await writeFile(join(root, "antelope.config.ts"), "export default {};\n");
    await mkdir(join(root, "src"));
    await mkdir(join(root, ".antelope"));
    await symlink(
      join(root, "antelope.config.ts"),
      join(root, "src", "cfg.ts"),
    );
    await symlink(join(root, ".antelope"), join(root, "src", "state"));
    await symlink("../antelope.mongodb.json", join(root, "src", "db.json"));
    const edits = [
      join(root, "src", "cfg.ts"),
      join(root, "src", "state", "build.json"),
      join(root, "src", "state", "build", "build.json"),
      join(root, "src", "db.json"),
    ];
    const descriptions = await Promise.all(
      edits.map((file_path) =>
        describeRequest({
          item: toolItemOfInput("Write", { file_path, content: "" }),
          args: { file_path, content: "" },
          hostProjectRoot: root,
          alwaysAskDependencies: true,
          alwaysAskBlockRemoval: true,
        }),
      ),
    );
    expect(descriptions.map((d) => d.alwaysAsk)).toEqual(edits.map(() => true));
  });
});
