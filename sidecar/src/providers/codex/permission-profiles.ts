import path from "node:path";
import { SECRET_FILE_GLOBS } from "../../agent/secret-file-globs.js";
import type { CodexReadablePaths } from "./readable-paths.js";

export const CODEX_READ_ONLY_PROFILE = "dms-assistant-read-only";

export interface CodexPermissionProfile {
  extraWorkspaceRoots: readonly string[];
  readablePaths: readonly string[];
  /** The secret files of every root, relative to it. */
  unreadableGlobs: readonly string[];
  /** The secret files of the guarded folders, by their full path. */
  guardedGlobs: readonly string[];
}

export interface CodexPermissionInput {
  hostProjectRoot: string;
  moduleRoots: readonly string[];
  readable: CodexReadablePaths;
}

const UNREADABLE_GLOBS = SECRET_FILE_GLOBS.map((glob) => `**/${glob}`);

function extraWorkspaceRoots(input: CodexPermissionInput): string[] {
  const host = path.resolve(input.hostProjectRoot);
  const { repositoryRoot } = input.readable;
  const roots = input.moduleRoots.map((root) => path.resolve(root));
  if (repositoryRoot !== undefined) roots.push(repositoryRoot);
  return [...new Set(roots)].filter((root) => root !== host);
}

/**
 * The one profile every mode runs under: read-only, network closed. A command
 * reads the project, its modules, the repository around it, all without their
 * secret files, and the tools it runs on; anything else needs the person's
 * approval, a link to it included. A writable profile cannot guard the
 * dependency and git hook files: Codex fails to write an approved patch to a
 * file such a profile keeps read-only.
 */
export function buildPermissionProfile(
  input: CodexPermissionInput,
): CodexPermissionProfile {
  return {
    extraWorkspaceRoots: extraWorkspaceRoots(input),
    readablePaths: input.readable.toolPaths,
    unreadableGlobs: UNREADABLE_GLOBS,
    guardedGlobs: input.readable.guardedFolders.flatMap((folder) =>
      UNREADABLE_GLOBS.map((glob) => `${folder}/${glob}`),
    ),
  };
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

/**
 * Codex expands the unreadable globs again before each sandboxed command, so
 * a secret file created mid-session is denied too. A deny also holds for a
 * command the person approved, so no other place is denied, only left out.
 */
export function buildPermissionProfileToml(
  input: CodexPermissionInput,
): string[] {
  const id = CODEX_READ_ONLY_PROFILE;
  const profile = buildPermissionProfile(input);
  return [
    `[permissions.${id}.workspace_roots]`,
    ...profile.extraWorkspaceRoots.map((root) => `${tomlString(root)} = true`),
    "",
    `[permissions.${id}.filesystem]`,
    '":minimal" = "read"',
    ...profile.readablePaths.map((entry) => `${tomlString(entry)} = "read"`),
    ...profile.guardedGlobs.map((glob) => `${tomlString(glob)} = "deny"`),
    "",
    `[permissions.${id}.filesystem.":workspace_roots"]`,
    '"." = "read"',
    ...profile.unreadableGlobs.map((glob) => `${tomlString(glob)} = "deny"`),
    "",
    `[permissions.${id}.network]`,
    "enabled = false",
    "",
  ];
}
