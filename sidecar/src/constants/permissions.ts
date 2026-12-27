import { UPLOADS_DIR_SEGMENT } from "./attachments.js";
import { SKILL_PLUGIN_WRAPPER_DIR } from "./claude.js";
import { STATE_DIR_SEGMENTS } from "./paths.js";

export const PERMISSION_DECISIONS = {
  ALLOW_ONCE: "allow_once",
  ALLOW_RULE: "allow_rule",
  DENY: "deny",
  DENY_ALL: "deny_all",
} as const;

/** How a request ended without an answer of the user's own. */
export const PERMISSION_SETTLEMENTS = {
  EXPIRED: "expired",
  CANCELLED: "cancelled",
} as const;

export const PERMISSION_LOG_PREFIX = "[permission]";
export const PERMISSION_TIMEOUT_REASON = "permission request timed out";
export const PERMISSION_UNKNOWN_REQUEST_REASON = "unknown request id";
export const PERMISSION_NOT_ANSWERABLE_REASON =
  "ignored an answer from a user the request is not theirs to answer";

export const PERMISSION_DENIED_MESSAGE = "Permission denied by user.";
export const PERMISSION_FEEDBACK_PREFIX = "The user denied this and said: ";
export const PERMISSION_EXPIRED_MESSAGE =
  "The permission request expired before the user answered, so it was denied. Do not retry it on your own: tell the user what you wanted to do, and they can ask again.";
export const PERMISSION_DENY_ALL_MESSAGE =
  "The user denied this and every other pending request, and stopped the turn.";

/**
 * The dependency manifests, lockfiles and package-manager settings an edit
 * changes dependencies through, and the files a package manager runs or reads
 * at install time.
 */
export const DEPENDENCY_FILE_NAMES: ReadonlySet<string> = new Set(
  [
    "package.json",
    "package.json5",
    "package.yaml",
    "pnpm-lock.yaml",
    "package-lock.json",
    "yarn.lock",
    "bun.lockb",
    "bun.lock",
    "npm-shrinkwrap.json",
    "pnpm-workspace.yaml",
    ".npmrc",
    ".pnpmfile.cjs",
    ".pnpmfile.mjs",
    ".yarnrc.yml",
    ".yarnrc",
    ".pnp.cjs",
    ".pnp.js",
    ".pnp.data.json",
    ".pnp.loader.mjs",
    "bunfig.toml",
  ].map((name) => name.toLowerCase()),
);

/**
 * The folders whose files Yarn runs on every command: its own release and its
 * plugins. Path endings, matched like `GIT_HOOK_PATHS`.
 */
export const DEPENDENCY_PATHS: readonly string[] = [
  ".yarn/releases/**",
  ".yarn/plugins/**",
];

const LEFTHOOK_CONFIG_NAMES = ["", "."].flatMap((dot) =>
  ["", "-local"].flatMap((local) =>
    ["yml", "yaml", "json", "jsonc", "toml"].map(
      (extension) => `${dot}lefthook${local}.${extension}`,
    ),
  ),
);

/**
 * The files that make git run code: everything inside a `.git` directory at
 * any depth (the hooks and config of the repository, of a submodule under
 * `.git/modules` and of a worktree under `.git/worktrees`; `core.hooksPath`
 * and `core.fsmonitor` name any program), and the config of the hook
 * managers. Each is a path ending, matched on lower-cased segments; `**`
 * stands for one or more trailing segments.
 */
export const GIT_HOOK_PATHS: readonly string[] = [
  ".git/**",
  ".husky/**",
  ...LEFTHOOK_CONFIG_NAMES,
  ".pre-commit-config.yaml",
  ".pre-commit-config.yml",
];

/**
 * The AntelopeJS project configuration. It names each database the project
 * connects, and the variable or literal that supplies its URL.
 */
export const PROJECT_CONFIG_FILE_NAME = "antelope.config.ts";

/**
 * The files AntelopeJS core merges into a module's configuration, by their
 * name: `antelope.<module>.json` beside the project configuration, and
 * `antelope.module.json` in a module.
 */
export const MODULE_CONFIG_FILE_PATTERN = /^antelope\..+\.json$/;

/**
 * The folder a scoped module's configuration file starts in: core writes the
 * module `@scope/name` as `antelope.@scope/name.json`.
 */
export const SCOPED_MODULE_CONFIG_PREFIX = "antelope.@";

/**
 * The project's state directory: the build artifact `ajs project start`
 * launches with its resolved configuration, and the module cache. A path
 * ending, matched on lower-cased segments like `GIT_HOOK_PATHS`.
 */
export const PROJECT_STATE_PATH = ".antelope/**";

const ASSISTANT_STATE_FOLDER = STATE_DIR_SEGMENTS.join("/");

/**
 * The assistant's own state in a project: its settings, conversations, change
 * sets and checkpoints. A path ending, matched like `GIT_HOOK_PATHS`.
 */
export const ASSISTANT_STATE_PATH = `${ASSISTANT_STATE_FOLDER}/**`;

/**
 * The folders of the assistant's state whose files the agent works with: the
 * skills it was given and the files the person attached.
 */
export const ASSISTANT_WORK_FOLDERS: readonly string[] = [
  `${ASSISTANT_STATE_FOLDER}/${SKILL_PLUGIN_WRAPPER_DIR}`,
  `${ASSISTANT_STATE_FOLDER}/${UPLOADS_DIR_SEGMENT}`,
];

export const SDK_PERMISSION_BEHAVIOR = {
  ALLOW: "allow",
  DENY: "deny",
} as const;
