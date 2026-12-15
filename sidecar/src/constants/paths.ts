import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export const SIDECAR_PACKAGE_JSON = resolve(here, "../../package.json");
export const STATE_DIR_SEGMENTS = [
  "node_modules",
  ".cache",
  "dms-assistant",
] as const;

/**
 * The project's folder for the assistant's temporary scripts and files: kept
 * inside the project so a command that works there counts as inside it, and
 * git-ignored and left out of every change set.
 */
export const SCRATCH_DIR_SEGMENTS = [".dms", "scratch"] as const;
export const SCRATCH_DIR_POSIX = SCRATCH_DIR_SEGMENTS.join("/");
export const SCRATCH_GITIGNORE_FILE_NAME = ".gitignore";
export const SCRATCH_GITIGNORE_CONTENT = "*\n";
export const SCRATCH_LOG_PREFIX = "[dms-assistant scratch]";

/**
 * A client-chosen identifier becomes a directory name through safeDirSegment:
 * everything outside this class is replaced, the label is capped so the whole
 * path stays under the Windows MAX_PATH budget, and a short digest of the raw
 * id keeps two ids that reduce to the same label apart.
 */
export const SEGMENT_UNSAFE_CHARS = /[^\w-]+/g;
export const SEGMENT_LABEL_MAX_LENGTH = 48;
export const SEGMENT_FALLBACK_LABEL = "conversation";
export const SEGMENT_HASH_ALGORITHM = "sha256";
export const SEGMENT_HASH_LENGTH = 8;
