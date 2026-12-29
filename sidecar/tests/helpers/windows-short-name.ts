import { execFileSync } from "node:child_process";

/** The 8.3 name Windows also gives `file`, or its own name on a drive that creates none. */
export function windowsShortName(file: string): string {
  return execFileSync(
    "cmd.exe",
    ["/d", "/c", `for %I in ("${file}") do @echo %~snxI`],
    { encoding: "utf8", windowsVerbatimArguments: true },
  ).trim();
}
