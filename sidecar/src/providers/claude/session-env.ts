import { mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ProviderSessionContext } from "../../agent/provider.js";
import {
  CLAUDE_CLI_DEFAULT_DIR,
  CLAUDE_CONFIG_DIR_ENV_VAR,
} from "../../constants/onboarding.js";
import { safeDirSegment } from "../../state/safe-segment.js";
import { buildClaudeEnv, type ClaudeProcessEnv } from "./config.js";

/** Under the sidecar's state directory: one config directory per member conversation. */
const MEMBER_CLAUDE_DIR_NAME = "member-claude";

/**
 * The directory the CLI keeps its state in for a member's conversation. It
 * never holds a login: the session's credential comes from its environment,
 * and the machine's own login lives in a directory the CLI is no longer told
 * about. Resuming the conversation's session finds its history here.
 */
function memberClaudeConfigDir(
  stateDir: string,
  conversationId: string,
): string {
  return path.join(
    stateDir,
    MEMBER_CLAUDE_DIR_NAME,
    safeDirSegment(conversationId),
  );
}

/** The folder the CLI started with `env` writes its plans in. */
export function claudePlansDirectory(env: ClaudeProcessEnv): string {
  const configDir = env[CLAUDE_CONFIG_DIR_ENV_VAR];
  const base =
    configDir === undefined || configDir === ""
      ? path.join(os.homedir(), CLAUDE_CLI_DEFAULT_DIR)
      : configDir;
  return path.resolve(base, "plans");
}

/** Removes what the CLI kept for a member's conversation. Never rejects. */
export async function removeMemberClaudeConfigDir(
  stateDir: string,
  conversationId: string,
): Promise<void> {
  await rm(memberClaudeConfigDir(stateDir, conversationId), {
    recursive: true,
    force: true,
  }).catch(() => undefined);
}

/**
 * The environment a Claude session starts with: the machine's when the turn
 * runs on it, the member's own credential and nothing of the machine's when it
 * runs on the member's. The member's config directory is made first.
 *
 * @throws Error when the session is the member's and the provider was given no state directory
 */
export async function sessionClaudeEnv(
  stateDir: string | undefined,
  ctx: ProviderSessionContext,
): Promise<ClaudeProcessEnv> {
  const credential = ctx.memberCredential;
  if (credential === undefined) {
    return buildClaudeEnv(process.env, ctx.hostProjectRoot);
  }
  if (credential.provider !== "claude") {
    throw new Error("A Codex credential cannot run a Claude session.");
  }
  if (stateDir === undefined) {
    throw new Error("A member's Claude session needs a state directory.");
  }
  const configDir = memberClaudeConfigDir(stateDir, ctx.conversationId);
  await mkdir(configDir, { recursive: true });
  return buildClaudeEnv(process.env, ctx.hostProjectRoot, () => undefined, {
    credential,
    configDir,
  });
}
