import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CODEX_HOME_INSTRUCTIONS_FILE_NAME } from "../../src/constants/codex.js";

/** The instructions file an app-server's home hands Codex. */
export function readHomeInstructions(codexHome: string): string {
  return readFileSync(
    join(codexHome, CODEX_HOME_INSTRUCTIONS_FILE_NAME),
    "utf8",
  );
}
