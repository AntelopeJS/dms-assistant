import type { LoadedSdk } from "./sdk-loader.js";

/**
 * The saved CLI session a query can resume, or null when there is none or the
 * CLI no longer has it: resuming an id it does not know fails the turn. The CLI
 * keys its sessions on the sidecar's working directory.
 */
export async function resolveResumableSession(
  sdk: LoadedSdk,
  savedSessionId: string | undefined,
): Promise<string | null> {
  if (savedSessionId === undefined) return null;
  try {
    const info = await sdk.getSessionInfo(savedSessionId, {
      dir: process.cwd(),
    });
    return info === undefined ? null : savedSessionId;
  } catch {
    return null;
  }
}

/** Deletes a CLI session from the disk; never rejects, and a session already gone is not an error. */
export async function deleteClaudeSession(
  sdk: LoadedSdk,
  sessionId: string,
): Promise<void> {
  try {
    await sdk.deleteSession(sessionId, { dir: process.cwd() });
  } catch {}
}
