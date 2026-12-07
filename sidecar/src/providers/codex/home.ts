import { mkdirSync } from "node:fs";
import { copyFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  CODEX_CONFIG_FILE_NAME,
  CODEX_HOME_DIR_NAME,
  CODEX_HOME_INSTRUCTIONS_FILE_NAME,
  CODEX_HOME_REMOVAL_FAILED_MESSAGE,
  CODEX_HOME_REMOVAL_RETRIES,
  CODEX_LOG_PREFIX,
  CODEX_PROJECT_INSTRUCTION_FILE_NAMES,
} from "../../constants/codex.js";
import { safeDirSegment } from "../../state/safe-segment.js";

/**
 * The isolated home for one conversation. The id is reduced to a safe segment
 * because this directory is removed recursively: a raw id would let the client
 * choose what gets deleted.
 */
export function codexHomeFor(stateDir: string, conversationId: string): string {
  return path.join(
    stateDir,
    CODEX_HOME_DIR_NAME,
    safeDirSegment(conversationId),
  );
}

const releasingHomes = new Map<string, Promise<void>>();

/** Records that the app-server of `codexHome` is being stopped, so nothing reuses the home before it is. */
export function trackRelease(codexHome: string, release: Promise<void>): void {
  releasingHomes.set(codexHome, release);
  void release.then(() => {
    if (releasingHomes.get(codexHome) === release) {
      releasingHomes.delete(codexHome);
    }
  });
}

async function isFile(file: string): Promise<boolean> {
  return stat(file).then(
    (info) => info.isFile(),
    () => false,
  );
}

/**
 * Replaces the home's copy of the project's instructions with the project's
 * current ones, and removes it when the project has none now, or when the
 * session reads none (`hostProjectRoot` undefined): the home outlives the
 * app-server, so its copy may be older than the project.
 */
async function copyProjectInstructions(
  hostProjectRoot: string | undefined,
  codexHome: string,
): Promise<void> {
  const target = path.join(codexHome, CODEX_HOME_INSTRUCTIONS_FILE_NAME);
  await rm(target, { force: true });
  if (hostProjectRoot === undefined) return;
  for (const name of CODEX_PROJECT_INSTRUCTION_FILE_NAMES) {
    const source = path.join(hostProjectRoot, name);
    if (await isFile(source)) {
      await copyFile(source, target);
      return;
    }
  }
}

/**
 * Makes the conversation's home ready for an app-server. The home is the
 * conversation's for as long as its saved Codex session: it holds the thread's
 * rollout, so it is created when missing and kept as it is, and only the files
 * the sidecar owns are written again. `instructionsRoot` is the project whose
 * instructions the session reads, undefined for a session that reads none.
 */
export async function prepareHome(
  stateDir: string,
  conversationId: string,
  instructionsRoot: string | undefined,
  configToml: string,
): Promise<string> {
  const codexHome = codexHomeFor(stateDir, conversationId);
  await releasingHomes.get(codexHome);
  mkdirSync(codexHome, { recursive: true });
  await writeFile(path.join(codexHome, CODEX_CONFIG_FILE_NAME), configToml);
  await copyProjectInstructions(instructionsRoot, codexHome);
  return codexHome;
}

/**
 * The whole home goes, not just sessions/: a fresh home already carries state,
 * logs, memories, goals and queue databases, all of which end up holding the
 * client's code.
 */
export async function removeHome(codexHome: string): Promise<void> {
  try {
    await rm(codexHome, {
      recursive: true,
      force: true,
      ...CODEX_HOME_REMOVAL_RETRIES,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(
      `${CODEX_LOG_PREFIX} ${CODEX_HOME_REMOVAL_FAILED_MESSAGE} ${codexHome}: ${reason}`,
    );
  }
}

/**
 * Removes the home of a deleted conversation, and with it the thread saved
 * there, once the release of the home in flight has settled.
 */
export async function removeCodexHome(
  stateDir: string,
  conversationId: string,
): Promise<void> {
  const codexHome = codexHomeFor(stateDir, conversationId);
  await releasingHomes.get(codexHome);
  await removeHome(codexHome);
}
