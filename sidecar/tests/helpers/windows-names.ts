import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parse } from "node:path";

function cmd(line: string): string {
  return spawnSync("cmd.exe", ["/d", "/c", line], {
    encoding: "utf8",
    windowsVerbatimArguments: true,
  }).stdout.trim();
}

/** The 8.3 name Windows also gives `file`, or its own name on a drive that creates none. */
export function windowsShortName(file: string): string {
  return cmd(`for %I in ("${file}") do @echo %~snxI`);
}

/** `path`, and on Windows the same path in lower case, on its drive as a device, and on its drive as a network share. */
export function pathsNaming(path: string): string[] {
  if (process.platform !== "win32") return [path];
  const { root } = parse(path);
  return [
    path,
    path.toLowerCase(),
    `\\\\?\\${path}`,
    `\\\\localhost\\${root.charAt(0)}$\\${path.slice(root.length)}`,
  ];
}

/** What `file` holds, as Node opens it or, for a name only other programs take, as `cmd.exe` does. */
export async function openedOnWindows(file: string): Promise<string> {
  return readFile(file, "utf8").catch(() => cmd(`type "${file}"`));
}
