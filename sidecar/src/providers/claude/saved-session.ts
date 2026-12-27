import { readFile } from "node:fs/promises";
import path from "node:path";
import type { SessionStore } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { CLAUDE_CONFIG_DIR_ENV_VAR } from "../../constants/onboarding.js";
import type { ClaudeProcessEnv } from "./config.js";
import { type LoadedSdk, loadSdk } from "./sdk-loader.js";

const transcriptEntrySchema = z.looseObject({ type: z.string() });

function parseTranscriptLine(line: string) {
  try {
    const entry = transcriptEntrySchema.safeParse(JSON.parse(line));
    return entry.success ? [entry.data] : [];
  } catch {
    return [];
  }
}

function transcriptsUnder(configDir: string): SessionStore {
  return {
    append: () => Promise.resolve(),
    load: async ({ projectKey, sessionId }) => {
      const file = path.join(
        configDir,
        "projects",
        projectKey,
        `${sessionId}.jsonl`,
      );
      return (await readFile(file, "utf8"))
        .split("\n")
        .flatMap(parseTranscriptLine);
    },
  };
}

/**
 * The saved CLI session a query can resume, or null when there is none or the
 * CLI no longer has it: resuming an id it does not know fails the turn. The CLI
 * keys its sessions on the sidecar's working directory, under the config
 * directory `env` names. The SDK looks under the sidecar's own, so the
 * transcripts of any other are read for it.
 */
export async function resolveResumableSession(
  sdk: LoadedSdk,
  savedSessionId: string | undefined,
  env: ClaudeProcessEnv | undefined,
): Promise<string | null> {
  if (savedSessionId === undefined) return null;
  const configDir = env?.[CLAUDE_CONFIG_DIR_ENV_VAR];
  const isSidecarsOwn =
    configDir === undefined ||
    configDir === process.env[CLAUDE_CONFIG_DIR_ENV_VAR];
  try {
    const info = await sdk.getSessionInfo(savedSessionId, {
      dir: process.cwd(),
      sessionStore: isSidecarsOwn ? undefined : transcriptsUnder(configDir),
    });
    return info === undefined ? null : savedSessionId;
  } catch {
    return null;
  }
}

/** Deletes a CLI session from the disk; never rejects, and a session already gone is not an error. */
export async function deleteClaudeSession(sessionId: string): Promise<void> {
  try {
    const sdk = await loadSdk();
    await sdk.deleteSession(sessionId, { dir: process.cwd() });
  } catch {}
}
