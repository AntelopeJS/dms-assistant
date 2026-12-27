import { chmod, rename, stat, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { STATE_FILE_ENCODING } from "../constants/state.js";

const TEMPORARY_SUFFIX = ".tmp";
const PERMISSION_BITS = 0o777;
const HeldTargetSchema = z.object({
  code: z.enum(["EACCES", "EBUSY", "EPERM"]),
});
const RENAME_ATTEMPTS = 10;
const RENAME_RETRY_MS = 50;

async function permissionsOf(file: string): Promise<number | undefined> {
  const found = await stat(file).catch(() => undefined);
  return found === undefined ? undefined : found.mode & PERMISSION_BITS;
}

async function renameOver(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const isHeld = HeldTargetSchema.safeParse(error).success;
      if (!isHeld || attempt === RENAME_ATTEMPTS) throw error;
      await sleep(RENAME_RETRY_MS);
    }
  }
}

/**
 * Replaces a file whole: the contents go to `<file>.tmp` beside it, which is
 * then renamed over it, so a process killed at any point leaves the old file or
 * the new one, never half of one. The file keeps its permissions. The next
 * write replaces a temporary file left by a killed one. On Windows a program
 * that has the file open, such as an antivirus, refuses the rename for a
 * moment, so it is tried again for half a second. Callers write a file one
 * write at a time. Contents given in pieces are written one piece after the
 * other, and other work runs in between.
 */
export async function writeFileWhole(
  file: string,
  contents: string | Iterable<string>,
): Promise<void> {
  const temporary = `${file}${TEMPORARY_SUFFIX}`;
  const mode = await permissionsOf(file);
  await writeFile(temporary, contents, { encoding: STATE_FILE_ENCODING, mode });
  if (mode !== undefined) await chmod(temporary, mode);
  await renameOver(temporary, file);
}
