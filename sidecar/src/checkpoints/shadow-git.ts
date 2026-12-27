import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import {
  AFTER_REF_SUFFIX,
  BEFORE_REF_SUFFIX,
  BINARY_DIFF_MARKER,
  BINARY_NUMSTAT,
  CHECKPOINT_EXCLUDES,
  CHECKPOINT_REF_PREFIX,
  GIT_COMMAND,
  GIT_MAX_BUFFER_BYTES,
  GIT_PATHS_PER_CALL,
  GIT_STATUS_BY_LETTER,
  GIT_TIMEOUT_MS,
} from "../constants/checkpoints.js";
import { writeTarget } from "../agent/write-target.js";
import type { ChangeSetFile } from "../state/types.js";
import { type ConflictMarkers, settleConflicts } from "./merge-lines.js";

const execFileAsync = promisify(execFile);
const NUL = "\0";
const TAB = "\t";
const EXCLUDE_FILE_SEGMENTS = ["info", "exclude"];
const ATTRIBUTES_FILE_SEGMENTS = ["info", "attributes"];
/** Wins over the project's own .gitattributes, so no line end is converted on the way in or out. */
const KEEP_LINE_ENDS = "* -text\n";
/** What a git killed in the middle of a write leaves behind, and every later git refuses to pass. */
const LEFTOVER_LOCKS = ["index.lock", "config.lock"];
const BYTES_AS_TEXT = "latin1";
/** Ends every file during a merge: git takes a last line without one for another line, and adds one before a conflict marker. */
const ADDED_LINE_END = "\n";
const COLLISION_FREE_MARKER_SIZE = 97;
const OURS_LABEL = "now";
const BASE_LABEL = "from";
const THEIRS_LABEL = "to";
const MERGE_MARKERS: ConflictMarkers = {
  ours: `${"<".repeat(COLLISION_FREE_MARKER_SIZE)} ${OURS_LABEL}`,
  base: `${"|".repeat(COLLISION_FREE_MARKER_SIZE)} ${BASE_LABEL}`,
  separator: "=".repeat(COLLISION_FREE_MARKER_SIZE),
  theirs: `${">".repeat(COLLISION_FREE_MARKER_SIZE)} ${THEIRS_LABEL}`,
};
const MAX_MERGE_CONFLICTS = 127;
const BINARY_MERGE_EXIT = 255;
const ConflictedMergeSchema = z.object({
  code: z.number().max(MAX_MERGE_CONFLICTS),
  stdout: z.string(),
});
const BinaryMergeSchema = z.object({ code: z.literal(BINARY_MERGE_EXIT) });
const DIFF_FILE_HEADER = "diff --git ";
const REGULAR_FILE_MODE_PREFIX = "100";
const REMOVED_ENTRY = `0 ${"0".repeat(40)}`;
/**
 * Global options on every call: pathspecs are literal file names, never globs,
 * and a path is never quoted or escaped in the output.
 */
const GIT_GLOBAL_ARGS = [
  "--literal-pathspecs",
  "-c",
  "core.quotepath=false",
  "-c",
  "core.autocrlf=false",
];
const REPO_CONFIG: ReadonlyArray<readonly [string, string]> = [
  ["gc.auto", "0"],
  ["core.autocrlf", "false"],
  ["core.quotepath", "false"],
];

export interface ShadowGitOptions {
  gitDir: string;
  workTree: string;
  /** Paths under the work tree to leave out, besides CHECKPOINT_EXCLUDES. */
  extraExcludes: string[];
}

interface FileDiff {
  text: string;
  isBinary: boolean;
}

/** What a tree holds at a path: git's file mode and the id of the content. */
export interface TreeFile {
  mode: string;
  blob: string;
}

interface MergeInput {
  ours: TreeFile;
  base: TreeFile;
  theirs: TreeFile;
}

interface MergedFile {
  file: TreeFile;
  overlaps: boolean;
}

/**
 * A git repository of its own that snapshots the project's work tree. It never
 * touches the project's `.git`: every call runs with GIT_DIR, GIT_WORK_TREE and
 * GIT_INDEX_FILE pointing at the shadow repository.
 */
export interface ShadowGit {
  isInstalled(): Promise<boolean>;
  init(): Promise<void>;
  /** Stages the whole work tree and answers its tree id. */
  snapshot(): Promise<string>;
  changedFiles(before: string, after: string): Promise<ChangeSetFile[]>;
  /** The diff of each of `files` between two trees, by path. */
  fileDiffs(
    before: string,
    after: string,
    files: readonly string[],
  ): Promise<Map<string, FileDiff>>;
  /** What `tree` holds at each of `paths`, those it lacks left out. */
  filesIn(tree: string, paths: string[]): Promise<Map<string, TreeFile>>;
  /** The files `to` holds under another path than `from`: the old path of each, then the new one. */
  renames(from: string, to: string): Promise<Map<string, string>>;
  /**
   * Makes the change from `base` to `theirs` on `ours`, and stores the result.
   * `overlaps` says that lines of `ours` were dropped for those of `theirs`.
   */
  merge(input: MergeInput): Promise<MergedFile>;
  /**
   * Writes files in the work tree, and deletes those given as undefined. A file
   * to delete whose folder is now reached through a link is no longer the one
   * the record names, so it stays.
   */
  write(files: ReadonlyMap<string, TreeFile | undefined>): Promise<void>;
  keep(id: string, before: string, after: string): Promise<void>;
  /** Lets go of the trees kept for `ids`; one git cannot let go of does not stop the others. */
  drop(ids: readonly string[]): Promise<void>;
  prune(): Promise<void>;
}

function gitEnv(options: ShadowGitOptions): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_DIR: options.gitDir,
    GIT_WORK_TREE: options.workTree,
    GIT_INDEX_FILE: indexOf(options),
  };
}

interface GitCall {
  input?: string;
  encoding?: BufferEncoding;
}

async function git(
  options: ShadowGitOptions,
  args: string[],
  { input, encoding = "utf8" }: GitCall = {},
): Promise<string> {
  const running = execFileAsync(GIT_COMMAND, [...GIT_GLOBAL_ARGS, ...args], {
    cwd: options.workTree,
    env: gitEnv(options),
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER_BYTES,
    encoding,
  });
  if (input !== undefined) {
    running.child.stdin?.on("error", () => undefined).end(input);
  }
  const { stdout } = await running;
  return stdout;
}

async function isInstalled(): Promise<boolean> {
  try {
    await execFileAsync(GIT_COMMAND, ["--version"], {
      timeout: GIT_TIMEOUT_MS,
    });
    return true;
  } catch {
    return false;
  }
}

function indexOf(options: ShadowGitOptions): string {
  return path.join(options.gitDir, "index");
}

/**
 * Makes the repository hold every file as it is on disk. An index filled
 * before that names the converted contents, and git reads no file again whose
 * time and size it knows, so the index goes and the next snapshot reads all.
 */
async function keepLineEnds(options: ShadowGitOptions): Promise<void> {
  const file = path.join(options.gitDir, ...ATTRIBUTES_FILE_SEGMENTS);
  const current = await readFile(file, "utf8").catch(() => undefined);
  if (current === KEEP_LINE_ENDS) return;
  await rm(indexOf(options), { force: true });
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, KEEP_LINE_ENDS);
}

function excludeLines(options: ShadowGitOptions): string {
  const extra = options.extraExcludes.map((entry) => `/${entry}/`);
  return [...CHECKPOINT_EXCLUDES, ...extra, ""].join("\n");
}

async function init(options: ShadowGitOptions): Promise<void> {
  await mkdir(options.gitDir, { recursive: true });
  for (const lock of LEFTOVER_LOCKS) {
    await rm(path.join(options.gitDir, lock), { force: true });
  }
  await git(options, ["init", "--quiet"]);
  for (const [key, value] of REPO_CONFIG) {
    await git(options, ["config", key, value]);
  }
  const excludeFile = path.join(options.gitDir, ...EXCLUDE_FILE_SEGMENTS);
  await mkdir(path.dirname(excludeFile), { recursive: true });
  await writeFile(excludeFile, excludeLines(options));
  await keepLineEnds(options);
}

async function snapshot(options: ShadowGitOptions): Promise<string> {
  await git(options, ["add", "--all", "--ignore-errors", "--", "."]).catch(
    () => undefined,
  );
  return (await git(options, ["write-tree"])).trim();
}

function parseNumstat(output: string): Map<string, ChangeSetFile> {
  const files = new Map<string, ChangeSetFile>();
  for (const record of output.split(NUL)) {
    const [added, removed, ...name] = record.split(TAB);
    const file = name.join(TAB);
    if (file.length === 0) continue;
    files.set(file, {
      path: file,
      status: "modified",
      added: added === BINARY_NUMSTAT ? 0 : Number(added),
      removed: removed === BINARY_NUMSTAT ? 0 : Number(removed),
    });
  }
  return files;
}

function applyStatuses(output: string, files: Map<string, ChangeSetFile>) {
  const parts = output.split(NUL);
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const letter = parts[i];
    const file = parts[i + 1];
    if (letter === undefined || file === undefined) continue;
    const entry = files.get(file);
    const status = GIT_STATUS_BY_LETTER.get(letter.charAt(0));
    if (entry !== undefined && status !== undefined) entry.status = status;
  }
}

async function changedFiles(
  options: ShadowGitOptions,
  before: string,
  after: string,
): Promise<ChangeSetFile[]> {
  if (before === after) return [];
  const range = ["-r", "--no-renames", "-z", before, after];
  const numstat = await git(options, ["diff-tree", "--numstat", ...range]);
  const files = parseNumstat(numstat);
  applyStatuses(
    await git(options, ["diff-tree", "--name-status", ...range]),
    files,
  );
  return [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** The diff of the whole range, or of `paths` alone; empty when git cannot answer it. */
function diffText(
  options: ShadowGitOptions,
  before: string,
  after: string,
  paths: string[] = [],
): Promise<string> {
  return git(options, [
    "diff",
    "--no-color",
    "--no-ext-diff",
    "--no-renames",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    before,
    after,
    "--",
    ...paths,
  ]).catch(() => "");
}

/**
 * The parts of a diff by their `diff --git` line. A file that became a link
 * has two parts under one line, kept together. Only a line feed ends a line
 * here: a carriage return can stand inside a changed line.
 */
function partsByHeader(diff: string): Map<string, string> {
  const parts = new Map<string, string>();
  for (const part of `\n${diff}`.split(`\n${DIFF_FILE_HEADER}`).slice(1)) {
    const header = part.split("\n", 1)[0] ?? "";
    const text = `${DIFF_FILE_HEADER}${part}\n`;
    parts.set(header, `${parts.get(header) ?? ""}${text}`);
  }
  return parts;
}

/**
 * Reads the whole range in one git call. A file its diff does not name plainly
 * is asked for alone: git quotes some paths, and a range past
 * GIT_MAX_BUFFER_BYTES answers nothing.
 */
async function fileDiffs(
  options: ShadowGitOptions,
  before: string,
  after: string,
  files: readonly string[],
): Promise<Map<string, FileDiff>> {
  const parts = partsByHeader(await diffText(options, before, after));
  const diffs = await Promise.all(
    files.map(async (file): Promise<[string, FileDiff]> => {
      const text =
        parts.get(`a/${file} b/${file}`) ??
        (await diffText(options, before, after, [file]));
      const isBinary = text.includes(`\n${BINARY_DIFF_MARKER}`);
      return [file, { text, isBinary }];
    }),
  );
  return new Map(diffs);
}

function chunks(items: string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < items.length; i += GIT_PATHS_PER_CALL) {
    out.push(items.slice(i, i + GIT_PATHS_PER_CALL));
  }
  return out;
}

async function filesIn(
  options: ShadowGitOptions,
  tree: string,
  paths: string[],
): Promise<Map<string, TreeFile>> {
  const asked = new Set(paths);
  const present = new Map<string, TreeFile>();
  for (const batch of chunks(paths)) {
    const listed = await git(options, [
      "ls-tree",
      "-r",
      "-z",
      tree,
      "--",
      ...batch,
    ]);
    for (const entry of listed.split(NUL)) {
      const [meta = "", ...name] = entry.split(TAB);
      const file = name.join(TAB);
      const [mode = "", , blob = ""] = meta.split(" ");
      if (asked.has(file)) present.set(file, { mode, blob });
    }
  }
  return present;
}

async function renames(
  options: ShadowGitOptions,
  from: string,
  to: string,
): Promise<Map<string, string>> {
  const output = await git(options, [
    "diff-tree",
    "-r",
    "-z",
    "--find-renames",
    "--diff-filter=R",
    "--name-status",
    from,
    to,
  ]);
  const parts = output.split(NUL);
  const moved = new Map<string, string>();
  for (let i = 0; i + 2 < parts.length; i += 3) {
    moved.set(parts[i + 1] ?? "", parts[i + 2] ?? "");
  }
  return moved;
}

async function mergeAsText(
  options: ShadowGitOptions,
  files: string[],
): Promise<string | undefined> {
  const labels = [OURS_LABEL, BASE_LABEL, THEIRS_LABEL];
  const args = [
    "merge-file",
    "-p",
    "--diff3",
    `--marker-size=${COLLISION_FREE_MARKER_SIZE}`,
    ...labels.flatMap((label) => ["-L", label]),
    ...files,
  ];
  try {
    return await git(options, args, { encoding: BYTES_AS_TEXT });
  } catch (err) {
    const conflicted = ConflictedMergeSchema.safeParse(err);
    if (conflicted.success) return conflicted.data.stdout;
    if (BinaryMergeSchema.safeParse(err).success) return undefined;
    throw err;
  }
}

function isRegular(file: TreeFile): boolean {
  return file.mode.startsWith(REGULAR_FILE_MODE_PREFIX);
}

async function mergeIn(
  options: ShadowGitOptions,
  folder: string,
  { ours, base, theirs }: MergeInput,
): Promise<MergedFile> {
  const paths = ["ours", "base", "theirs"].map((name) =>
    path.join(folder, name),
  );
  const contents = await Promise.all(
    [ours, base, theirs].map(({ blob }) =>
      git(options, ["cat-file", "blob", blob], { encoding: BYTES_AS_TEXT }),
    ),
  );
  await Promise.all(
    paths.map((file, i) =>
      writeFile(file, `${contents[i] ?? ""}${ADDED_LINE_END}`, BYTES_AS_TEXT),
    ),
  );
  const merged = await mergeAsText(options, paths);
  if (merged === undefined) return { file: theirs, overlaps: true };
  const { text, overlaps } = settleConflicts(merged, MERGE_MARKERS);
  const result = path.join(folder, "merged");
  await writeFile(result, text.slice(0, -ADDED_LINE_END.length), BYTES_AS_TEXT);
  const blob = await git(options, [
    "hash-object",
    "-w",
    "--no-filters",
    result,
  ]);
  const mode = ours.mode === base.mode ? theirs.mode : ours.mode;
  return { file: { mode, blob: blob.trim() }, overlaps };
}

async function merge(
  options: ShadowGitOptions,
  input: MergeInput,
): Promise<MergedFile> {
  if (![input.ours, input.base, input.theirs].every(isRegular)) {
    return { file: input.theirs, overlaps: true };
  }
  const folder = await mkdtemp(path.join(options.gitDir, "merge-"));
  try {
    return await mergeIn(options, folder, input);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Whether no folder on the way to `file` in the work tree is a link. */
function isInRealFolder(options: ShadowGitOptions, file: string): boolean {
  const root = writeTarget(options.workTree, options.workTree);
  const folder = path.dirname(file);
  return (
    root !== undefined &&
    writeTarget(folder, root) === path.resolve(root, folder)
  );
}

async function write(
  options: ShadowGitOptions,
  files: ReadonlyMap<string, TreeFile | undefined>,
): Promise<void> {
  const gone = [...files].flatMap(([file, content]) =>
    content === undefined ? [file] : [],
  );
  const kept = [...files].flatMap(([file, content]) =>
    content === undefined ? [] : [{ file, ...content }],
  );
  const entries = [
    ...gone.map((file) => `${REMOVED_ENTRY}${TAB}${file}${NUL}`),
    ...kept.map(({ file, mode, blob }) => `${mode} ${blob}${TAB}${file}${NUL}`),
  ];
  await git(options, ["update-index", "-z", "--index-info"], {
    input: entries.join(""),
  });
  await Promise.all(
    gone
      .filter((file) => isInRealFolder(options, file))
      .map((file) => rm(path.join(options.workTree, file), { force: true })),
  );
  await git(options, ["checkout-index", "--force", "-z", "--stdin"], {
    input: kept.map(({ file }) => `${file}${NUL}`).join(""),
  });
}

function refOf(id: string, suffix: string): string {
  return `${CHECKPOINT_REF_PREFIX}${id}${suffix}`;
}

export function createShadowGit(options: ShadowGitOptions): ShadowGit {
  return {
    isInstalled,
    init: () => init(options),
    snapshot: () => snapshot(options),
    changedFiles: (before, after) => changedFiles(options, before, after),
    fileDiffs: (before, after, files) =>
      fileDiffs(options, before, after, files),
    filesIn: (tree, paths) => filesIn(options, tree, paths),
    renames: (from, to) => renames(options, from, to),
    merge: (input) => merge(options, input),
    write: (files) => write(options, files),
    async keep(id, before, after) {
      await git(options, ["update-ref", refOf(id, BEFORE_REF_SUFFIX), before]);
      await git(options, ["update-ref", refOf(id, AFTER_REF_SUFFIX), after]);
    },
    async drop(ids) {
      const deletions = ids.flatMap((id) =>
        [BEFORE_REF_SUFFIX, AFTER_REF_SUFFIX].map(
          (suffix) => `delete ${refOf(id, suffix)}\n`,
        ),
      );
      const run = (lines: string[]) =>
        git(options, ["update-ref", "--stdin"], { input: lines.join("") });
      await run(deletions).catch(async () => {
        for (const line of deletions) await run([line]).catch(() => undefined);
      });
    },
    async prune() {
      await git(options, ["gc", "--prune=now", "--quiet"]);
    },
  };
}
