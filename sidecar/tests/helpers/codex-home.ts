import { readFileSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  CODEX_CONFIG_FILE_NAME,
  CODEX_HOME_INSTRUCTIONS_FILE_NAME,
  CODEX_HOME_REMOVAL_RETRIES,
} from "../../src/constants/codex.js";
import { JsonValueSchema } from "../../src/protocol/json.js";
import { codexHomeFor } from "../../src/providers/codex/home.js";

const CATALOG_PATH_PATTERN = /^model_catalog_json = "(.+)"$/m;

const CATALOG = z.object({
  models: z.array(z.record(z.string(), JsonValueSchema)),
});

/** The instructions file an app-server's home hands Codex. */
export function readHomeInstructions(codexHome: string): string {
  return readFileSync(
    join(codexHome, CODEX_HOME_INSTRUCTIONS_FILE_NAME),
    "utf8",
  );
}

/** The config.toml of a live conversation's Codex home. */
export function readCodexConfig(
  stateDir: string,
  conversationId: string,
): Promise<string> {
  return readFile(
    join(codexHomeFor(stateDir, conversationId), CODEX_CONFIG_FILE_NAME),
    "utf8",
  );
}

/** The models of the catalog a config.toml points Codex at. */
export async function readConfiguredCatalog(
  configToml: string,
): Promise<z.infer<typeof CATALOG>["models"]> {
  const file = CATALOG_PATH_PATTERN.exec(configToml)?.[1];
  if (file === undefined) throw new Error("no model_catalog_json in config");
  const raw = await readFile(z.string().parse(JSON.parse(`"${file}"`)), "utf8");
  return CATALOG.parse(JSON.parse(raw)).models;
}

/**
 * Removes a folder a stopped app-server worked in, retried the way the
 * sidecar removes a Codex home: Windows keeps the killed process tree's
 * files open for a moment after it exits.
 */
export function removeCodexFolder(folder: string): Promise<void> {
  return rm(folder, {
    recursive: true,
    force: true,
    ...CODEX_HOME_REMOVAL_RETRIES,
  });
}
