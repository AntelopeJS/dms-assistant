import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  GIT_CONFIG_FILES,
  GIT_FOLDERS_ARGUMENTS,
  HOME_READABLE_PATHS,
  MACOS_GUARDED_FOLDERS,
  SYSTEM_READABLE_PATHS,
} from "../../constants/codex-sandbox.js";
import { XDG_CONFIG_HOME_ENV } from "../../constants/chatgpt.js";
import { PLATFORM_MACOS } from "../../constants/platform.js";
import { isWithinDirectory } from "../../agent/edit-targets.js";

const execFileAsync = promisify(execFile);

/** Where a sandboxed Codex command may read, beside the project and its modules. */
export interface CodexReadablePaths {
  /** The git repository around the project, when there is one to open whole. */
  repositoryRoot: string | undefined;
  /** Tools and settings a command needs to run, and the skills' folders. */
  toolPaths: readonly string[];
  /** Folders Codex opens by itself, whose secret files stay closed. */
  guardedFolders: readonly string[];
}

export interface CodexReadableInput {
  hostProjectRoot: string;
  codexBinary: string;
  skillRoots: readonly string[];
  /**
   * An empty folder in the temporary folder. Opening it is what makes the
   * temporary folder exist in the sandbox, where pnpm fails without one, while
   * the rest of what is in it stays out.
   */
  temporaryFolder: string;
}

interface GitFolders {
  repositoryRoot: string | undefined;
  gitFolders: readonly string[];
}

/**
 * The repository `projectRoot` is in, and the folders that hold its git data,
 * which lie elsewhere for a worktree. A repository rooted at the home folder
 * or above it is not opened: it would open the whole home folder.
 */
async function gitFoldersOf(projectRoot: string): Promise<GitFolders> {
  try {
    const { stdout } = await execFileAsync("git", [...GIT_FOLDERS_ARGUMENTS], {
      cwd: projectRoot,
      windowsHide: true,
    });
    const [topLevel = "", ...gitFolders] = stdout
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => path.resolve(line));
    const holdsHome = isWithinDirectory(
      topLevel,
      realpathSync.native(homedir()),
    );
    return { repositoryRoot: holdsHome ? undefined : topLevel, gitFolders };
  } catch {
    return { repositoryRoot: undefined, gitFolders: [] };
  }
}

/** The folder a program is installed in: the parent of its `bin`, else its own. */
function installFolder(binary: string): string {
  const folder = path.dirname(binary);
  return path.basename(folder) === "bin" ? path.dirname(folder) : folder;
}

function gitConfigFiles(home: string): string[] {
  const configured = process.env[XDG_CONFIG_HOME_ENV];
  const config =
    configured === undefined || configured === ""
      ? path.join(home, ".config")
      : configured;
  return GIT_CONFIG_FILES.map((file) => path.join(config, "git", file));
}

/**
 * What a sandboxed command may read outside the project, listed instead of
 * the whole disk: Codex takes no deny pattern from the root of the disk, and
 * fails every command when one meets a folder it cannot open, so a `.env`
 * elsewhere can only be kept back by not opening the folder it is in.
 */
export async function codexReadablePaths(
  input: CodexReadableInput,
): Promise<CodexReadablePaths> {
  const home = homedir();
  const { repositoryRoot, gitFolders } = await gitFoldersOf(
    input.hostProjectRoot,
  );
  const toolPaths = [
    installFolder(input.codexBinary),
    installFolder(realpathSync(process.execPath)),
    ...SYSTEM_READABLE_PATHS,
    ...HOME_READABLE_PATHS.map((entry) => path.join(home, entry)),
    ...gitConfigFiles(home),
    ...gitFolders,
    input.temporaryFolder,
    ...input.skillRoots.map((root) => path.resolve(root)),
  ];
  return {
    repositoryRoot,
    guardedFolders:
      process.platform === PLATFORM_MACOS ? MACOS_GUARDED_FOLDERS : [],
    toolPaths: [...new Set(toolPaths)].filter(
      (entry) => entry !== home && existsSync(entry),
    ),
  };
}
