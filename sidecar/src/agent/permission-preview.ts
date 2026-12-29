import { readFile, stat } from "node:fs/promises";
import { dirname } from "node:path";
import type { PermissionKind } from "../constants/audit.js";
import type { BUILDER_TOOL_NAMES } from "../constants/builder.js";
import type {
  CommandPreviewType,
  DestructivePreviewType,
  DiffPreviewType,
  HeldPreviewType,
  HeldToolPreviewType,
  PermissionPreviewType,
} from "../protocol/events.js";
import { JsonValueSchema } from "../protocol/json.js";
import type { PermissionRuleType } from "../protocol/messages.js";
import type {
  FileEdit,
  ReplaceStep,
  ToolItem,
  ToolItemOf,
} from "../protocol/tool-items.js";
import {
  commandRulePrefix,
  detectDependencyChange,
} from "./command-analysis.js";
import {
  projectRelative,
  readStringArg,
  resolveInProject,
  type ToolArgs,
  ToolArgsSchema,
} from "./edit-targets.js";
import {
  isAssistantStateFile,
  isDependencyFile,
  isGitFile,
  isGitHookFile,
  isProjectConfigFile,
} from "./always-ask-files.js";
import type { HoldMatch } from "./held-calls.js";
import {
  asksBeforeBlockRemoval,
  editedPaths,
  permissionKindOf,
} from "./item-kinds.js";
import { type DiffStats, diffTexts, parseUnifiedDiff } from "./line-diff.js";

/**
 * Files above this size are not read for a preview: the card would not show
 * them usefully and the read would stall the request.
 */
const MAX_PREVIEW_FILE_BYTES = 2 * 1024 * 1024;
const FILE_ENCODING = "utf8";
const DELETION_TARGET_KEYS: readonly string[] = [
  "pageRef",
  "ref",
  "path",
  "query",
];
const DATA_DELETING_TOOL_NAME: (typeof BUILDER_TOOL_NAMES)[number] =
  "builder_delete_resource";
const KEEP_DATA_ARG = "keepData";

/** What the bus needs to know to present, scope and gate one request. */
export interface RequestDescription {
  kind: PermissionKind;
  alwaysAsk: boolean;
  preview: PermissionPreviewType;
  ruleOptions: PermissionRuleType[];
}

/** What decides whether a request asks the person in every mode. */
export interface AlwaysAskSubject {
  item: ToolItem;
  hostProjectRoot: string;
  alwaysAskDependencies: boolean;
  alwaysAskBlockRemoval: boolean;
}

export interface DescribeOptions extends AlwaysAskSubject {
  /** The call's own arguments, which the generic card lists. */
  args: unknown;
  /** Set when the DMS holds the call, or another call to its tool. */
  held?: HoldMatch;
}

interface ParsedOptions extends Omit<DescribeOptions, "args"> {
  args: ToolArgs;
}

function readString(args: ToolArgs, key: string): string {
  return readStringArg(args, key) ?? "";
}

async function readCurrent(path: string): Promise<string | null> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > MAX_PREVIEW_FILE_BYTES) return "";
    return await readFile(path, FILE_ENCODING);
  } catch {
    return null;
  }
}

function replaceOnce(
  text: string,
  oldString: string,
  newString: string,
  replaceAll: boolean,
): string | null {
  if (oldString.length === 0 || !text.includes(oldString)) return null;
  if (replaceAll) return text.split(oldString).join(newString);
  return text.replace(oldString, () => newString);
}

function applyReplaceStep(
  text: string | null,
  step: ReplaceStep,
): string | null {
  if (text === null) return null;
  return replaceOnce(text, step.oldText, step.newText, step.replaceAll);
}

/** Agents write a replacement with bare line feeds, whatever the file ends its lines with. */
function withLineFeeds(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

/**
 * The diff replacing text would make to `current`. When the text to replace is
 * not in the file (or there is no file yet), the first step's replacement is
 * shown on its own rather than nothing.
 */
function replacementDiff(
  steps: readonly ReplaceStep[],
  current: string | null,
): DiffStats {
  const before = current === null ? null : withLineFeeds(current);
  const edited = steps
    .map((step) => ({
      ...step,
      oldText: withLineFeeds(step.oldText),
      newText: withLineFeeds(step.newText),
    }))
    .reduce(applyReplaceStep, before);
  if (edited !== null && before !== null) return diffTexts(before, edited);
  const fallback = steps[0];
  return diffTexts(fallback?.oldText ?? "", fallback?.newText ?? "");
}

/** The diff a Codex patch makes to one file, whose content is `current` when known. */
export function patchDiff(
  edit: Extract<FileEdit, { type: "patch" }>,
  current: string | null,
): DiffStats {
  switch (edit.kind) {
    case "add":
      return diffTexts("", edit.diff);
    case "delete":
      return diffTexts(current ?? edit.diff, "");
    case "update":
      return parseUnifiedDiff(edit.diff);
  }
}

/** The diff an edit would make to `current`. */
function plannedDiff(edit: FileEdit, current: string | null): DiffStats {
  switch (edit.type) {
    case "write":
      return diffTexts(current ?? "", edit.content);
    case "replace":
      return replacementDiff(edit.steps, current);
    case "patch":
      return patchDiff(edit, current);
    case "notebook":
      return diffTexts("", "");
  }
}

/** The diff of an edit of one file; null for a move or several files, whose card lists every change. */
async function diffPreview(
  options: ParsedOptions,
  item: ToolItemOf<"file_change">,
): Promise<DiffPreviewType | null> {
  const [change, ...others] = item.changes;
  if (change === undefined || change.path === "") return null;
  if (others.length > 0 || change.movePath !== undefined) return null;
  const path = resolveInProject(options.hostProjectRoot, change.path);
  const current = await readCurrent(path);
  const isAdded = change.edit.type === "patch" && change.edit.kind === "add";
  return {
    type: "diff",
    path,
    relativePath: projectRelative(options.hostProjectRoot, path),
    isNewFile: current === null || isAdded,
    ...plannedDiff(change.edit, current),
  };
}

function commandPreview(
  options: ParsedOptions,
  item: ToolItemOf<"command">,
): CommandPreviewType {
  const change = detectDependencyChange(item.command);
  const preview: CommandPreviewType = {
    type: "command",
    command: item.command,
    cwd: readString(options.args, "cwd") || options.hostProjectRoot,
  };
  if (change === null) return preview;
  return { ...preview, effect: change.effect, touches: change.touches };
}

function destructivePreview(
  item: ToolItemOf<"mcp_tool">,
): DestructivePreviewType {
  const operation = item.tool;
  const key = DELETION_TARGET_KEYS.find(
    (candidate) => readString(item.args, candidate) !== "",
  );
  const target = key === undefined ? "" : readString(item.args, key);
  const deletesData =
    operation === DATA_DELETING_TOOL_NAME && item.args[KEEP_DATA_ARG] !== true;
  if (!deletesData) {
    return {
      type: "destructive",
      operation,
      target,
      consequence: "removes_code",
    };
  }
  return {
    type: "destructive",
    operation,
    target,
    consequence: "deletes_data",
    confirmText: target,
  };
}

function webPreview(
  options: ParsedOptions,
  item: ToolItemOf<"web_fetch">,
): PermissionPreviewType {
  const host = hostOf(item.url);
  if (host === null) return genericPreview(options);
  return { type: "web", url: item.url, host };
}

function genericPreview(options: ParsedOptions): PermissionPreviewType {
  return { type: "generic", args: options.args };
}

function heldPreview(
  options: ParsedOptions,
  item: ToolItemOf<"mcp_tool">,
  held: HoldMatch,
): HeldPreviewType | HeldToolPreviewType {
  const operation = item.tool;
  if (held.match === "same_tool") {
    return { type: "held_tool", operation, args: options.args };
  }
  return {
    type: "held",
    operation,
    details: held.preview ?? JsonValueSchema.catch({}).parse(options.args),
  };
}

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

type PreviewBuilder = (
  options: ParsedOptions,
) => Promise<PermissionPreviewType>;

const PREVIEW_BY_KIND: Record<PermissionKind, PreviewBuilder> = {
  edit: async (options) =>
    options.item.type === "file_change"
      ? ((await diffPreview(options, options.item)) ?? genericPreview(options))
      : genericPreview(options),
  command: async (options) =>
    options.item.type === "command"
      ? commandPreview(options, options.item)
      : genericPreview(options),
  web: async (options) =>
    options.item.type === "web_fetch"
      ? webPreview(options, options.item)
      : genericPreview(options),
  destructive: async (options) =>
    options.item.type === "mcp_tool"
      ? destructivePreview(options.item)
      : genericPreview(options),
  builder: async (options) =>
    options.held === undefined || options.item.type !== "mcp_tool"
      ? genericPreview(options)
      : heldPreview(options, options.item, options.held),
  other: async (options) => genericPreview(options),
};

/** Every file the call writes, resolved against the project. */
function resolvedEditedPaths(subject: AlwaysAskSubject): string[] {
  return editedPaths(subject.item).map((target) =>
    resolveInProject(subject.hostProjectRoot, target),
  );
}

function isDependencyChange(subject: AlwaysAskSubject): boolean {
  const { item } = subject;
  if (item.type === "command") {
    return detectDependencyChange(item.command) !== null;
  }
  return resolvedEditedPaths(subject).some(isDependencyFile);
}

/**
 * Whether a request asks the person in every mode and offers no rule: an edit
 * of a file that makes git run code, of `antelope.config.ts`, which names the
 * URL of each database the project connects, or of a file the assistant keeps
 * its own settings in, and, while their settings are on,
 * a block removal and a dependency change by command or by editing a
 * dependency file.
 */
export function isAlwaysAsk(subject: AlwaysAskSubject): boolean {
  if (asksBeforeBlockRemoval(subject.item, subject)) return true;
  return (
    resolvedEditedPaths(subject).some(
      (path) =>
        isGitFile(path) ||
        isGitHookFile(path) ||
        isProjectConfigFile(path) ||
        isAssistantStateFile(path),
    ) ||
    (subject.alwaysAskDependencies && isDependencyChange(subject))
  );
}

function editRuleOptions(options: ParsedOptions): PermissionRuleType[] {
  const targets = resolvedEditedPaths(options);
  const [first] = targets;
  if (first === undefined) return [];
  const relativeOf = (path: string): string =>
    projectRelative(options.hostProjectRoot, path);
  const directories = new Set(targets.map((path) => dirname(path)));
  const fileRules: PermissionRuleType[] =
    targets.length === 1 ? [{ kind: "file", value: relativeOf(first) }] : [];
  const directoryRules: PermissionRuleType[] =
    directories.size === 1
      ? [{ kind: "directory", value: relativeOf(dirname(first)) }]
      : [];
  return [...fileRules, ...directoryRules];
}

function commandRuleOptions(item: ToolItemOf<"command">): PermissionRuleType[] {
  const prefix = commandRulePrefix(item.command);
  return prefix === null ? [] : [{ kind: "command", value: prefix }];
}

function webRuleOptions(item: ToolItemOf<"web_fetch">): PermissionRuleType[] {
  const host = hostOf(item.url);
  return host === null ? [] : [{ kind: "domain", value: host }];
}

function ruleOptionsOf(options: ParsedOptions): PermissionRuleType[] {
  const { item } = options;
  switch (item.type) {
    case "file_change":
      return editRuleOptions(options);
    case "command":
      return commandRuleOptions(item);
    case "web_fetch":
      return webRuleOptions(item);
    default:
      return [];
  }
}

/**
 * Everything the approval card shows about one request: what kind it is, the
 * diff / command / deletion it would make, whether it must always be asked,
 * and the rule scopes it may offer (none for an always-ask request).
 */
export async function describeRequest(
  described: DescribeOptions,
): Promise<RequestDescription> {
  const options = { ...described, args: ToolArgsSchema.parse(described.args) };
  const kind = permissionKindOf(options.item);
  const alwaysAsk = isAlwaysAsk(options);
  const preview = await PREVIEW_BY_KIND[kind](options);
  const ruleOptions = alwaysAsk ? [] : ruleOptionsOf(options);
  return { kind, alwaysAsk, preview, ruleOptions };
}
