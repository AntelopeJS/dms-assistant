import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { CLAUDE_AUTH_FILE_NAME } from "../../constants/onboarding.js";
import { machineConfigDir } from "../../state/machine-config-dir.js";
import { writePrivateFile } from "../../state/private-file.js";

/** The Claude token a developer pasted into the onboarding popup. */
export interface SavedClaudeToken {
  token: string;
  email?: string;
  plan?: string;
  savedAt: string;
}

export function claudeAuthFile(): string {
  return path.join(machineConfigDir(), CLAUDE_AUTH_FILE_NAME);
}

const savedTokenSchema = z.looseObject({
  token: z.string().min(1),
  email: z.string().optional().catch(undefined),
  plan: z.string().optional().catch(undefined),
  savedAt: z.string().catch(""),
});

/**
 * The saved token, or undefined when there is none or the file is unreadable.
 * Synchronous: the environment the agent starts with is built synchronously.
 */
export function readSavedClaudeToken(): SavedClaudeToken | undefined {
  try {
    const record = savedTokenSchema.safeParse(
      JSON.parse(readFileSync(claudeAuthFile(), "utf8")),
    );
    if (!record.success) return undefined;
    const { token, email, plan, savedAt } = record.data;
    return { token, email, plan, savedAt };
  } catch {
    return undefined;
  }
}

/**
 * Readable by the current account only, and never seen half written: see
 * {@link writePrivateFile}.
 */
export async function writeSavedClaudeToken(
  saved: Omit<SavedClaudeToken, "savedAt">,
): Promise<void> {
  const record: SavedClaudeToken = {
    ...saved,
    savedAt: new Date().toISOString(),
  };
  await writePrivateFile(claudeAuthFile(), JSON.stringify(record, null, 2));
}
