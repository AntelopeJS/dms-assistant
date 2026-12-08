import { createHash } from "node:crypto";
import type { MemberAiCredential } from "../protocol/messages.js";

/**
 * What decides whether a live session may keep serving a member's turns: the
 * same key, the same session. A Claude session runs on its credential for its
 * whole life, so a new token or key opens a new one. A Codex session reads its
 * token from the sidecar on demand, so a rotated token changes nothing in it.
 * Undefined when turns run on no member credential.
 */
export function memberCredentialKey(
  credential: MemberAiCredential | undefined,
): string | undefined {
  if (credential === undefined) return undefined;
  if (credential.provider === "codex") return "codex";
  const digest = createHash("sha256").update(credential.secret).digest("hex");
  return `claude:${credential.kind}:${digest}`;
}
