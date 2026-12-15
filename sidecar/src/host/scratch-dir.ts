import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  SCRATCH_DIR_SEGMENTS,
  SCRATCH_GITIGNORE_CONTENT,
  SCRATCH_GITIGNORE_FILE_NAME,
  SCRATCH_LOG_PREFIX,
} from "../constants/paths.js";

/**
 * Creates the project's scratch folder with a `.gitignore` that ignores
 * everything in it, itself included, so the project's git shows nothing of it
 * and the project's own `.gitignore` stays untouched. Safe to run again; a
 * failure warns and leaves the sidecar running.
 */
export async function ensureScratchDir(root: string): Promise<void> {
  const dir = path.join(root, ...SCRATCH_DIR_SEGMENTS);
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, SCRATCH_GITIGNORE_FILE_NAME),
      SCRATCH_GITIGNORE_CONTENT,
    );
  } catch (err) {
    console.warn(`${SCRATCH_LOG_PREFIX} unavailable: ${String(err)}`);
  }
}
