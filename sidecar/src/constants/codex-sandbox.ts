/** Prints the root of the repository, then its git folder and the one its worktrees share. */
export const GIT_FOLDERS_ARGUMENTS = [
  "rev-parse",
  "--path-format=absolute",
  "--show-toplevel",
  "--git-dir",
  "--git-common-dir",
] as const;

/** The files of git's own configuration folder a command needs; its `credentials` is left out. */
export const GIT_CONFIG_FILES = ["config", "ignore", "attributes"] as const;

/**
 * Folders of installed tools outside the ones Codex's own `:minimal` set
 * holds. `/opt` is not opened whole: an application there keeps its `.env`.
 */
export const SYSTEM_READABLE_PATHS = [
  "/usr/local",
  "/opt/homebrew",
  "/home/linuxbrew/.linuxbrew",
  "/Library/Developer/CommandLineTools",
  "/Applications/Xcode.app",
  "/run/current-system",
] as const;

/**
 * Folders `:minimal` opens on macOS where a person or a service can keep a
 * `.env`. Only macOS takes a deny pattern there: Linux would search the folder
 * before each command, and fail it on the first subfolder it cannot open.
 */
export const MACOS_GUARDED_FOLDERS = [
  "/private/tmp",
  "/private/var/tmp",
  "/private/etc",
] as const;

/**
 * What a command needs of the home folder to run: the shells' startup files,
 * without which a login shell loses its `PATH`, git's configuration, and the
 * folders version managers install tools in. None of these is a place a
 * person keeps a project in.
 */
export const HOME_READABLE_PATHS = [
  ".profile",
  ".bash_profile",
  ".bash_login",
  ".bashrc",
  ".zshenv",
  ".zprofile",
  ".zshrc",
  ".zlogin",
  ".config/fish",
  ".gitconfig",
  ".local/bin",
  ".nvm",
  ".volta",
  ".fnm",
  ".local/share/fnm",
  "Library/Application Support/fnm",
  ".asdf",
  ".local/share/mise",
  ".proto",
  ".cache/node/corepack",
  "Library/Caches/node/corepack",
  "AppData/Local/node/corepack",
  ".local/share/pnpm",
  "Library/pnpm",
  "AppData/Local/pnpm",
  ".bun/bin",
  ".deno/bin",
  ".cargo/bin",
  ".cargo/env",
  ".rustup",
  ".pyenv",
  ".local/share/uv",
  ".nix-profile",
] as const;
