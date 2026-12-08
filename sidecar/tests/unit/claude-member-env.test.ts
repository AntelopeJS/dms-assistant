import { describe, expect, it, vi } from "vitest";
import { buildClaudeEnv } from "../../src/providers/claude/config.js";

const MEMBER_DIR = "/state/member-claude/conversation-1";
const PROJECT = "/srv/project-without-secrets";
const MACHINE_ENV = {
  PATH: "/usr/bin",
  HOME: "/home/server",
  CLAUDE_CODE_OAUTH_TOKEN: "machine-oauth",
  ANTHROPIC_API_KEY: "machine-key",
  ANTHROPIC_AUTH_TOKEN: "machine-auth",
  ANTHROPIC_BASE_URL: "https://proxy.machine.example",
  ANTHROPIC_MODEL: "machine-model",
  CLAUDE_CODE_USE_BEDROCK: "1",
  CLAUDE_CODE_OAUTH_REFRESH_TOKEN: "machine-refresh",
  CLAUDE_CONFIG_DIR: "/home/server/.claude",
};

type MemberClaude = Parameters<typeof buildClaudeEnv>[3];

function memberEnv(kind: "oauth-token" | "api-key", secret: string) {
  const readSaved = vi.fn(() => ({
    token: "saved-onboarding-token",
    savedAt: "2026-01-01",
  }));
  const member: MemberClaude = {
    credential: { provider: "claude", kind, secret },
    configDir: MEMBER_DIR,
  };
  const env = buildClaudeEnv(MACHINE_ENV, PROJECT, readSaved, member);
  return { env, readSaved };
}

function valuesOf(env: Record<string, string | undefined>): string[] {
  return Object.values(env).flatMap((value) =>
    value === undefined ? [] : [value],
  );
}

describe("a member's Claude environment", () => {
  it("carries the member's oauth token and no credential of the machine", () => {
    const { env } = memberEnv("oauth-token", "member-oauth");
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe("member-oauth");
    const values = valuesOf(env);
    for (const leaked of [
      "machine-oauth",
      "machine-key",
      "machine-auth",
      "machine-refresh",
      "saved-onboarding-token",
      "https://proxy.machine.example",
    ]) {
      expect(values).not.toContain(leaked);
    }
    for (const name of [
      "ANTHROPIC_API_KEY",
      "ANTHROPIC_AUTH_TOKEN",
      "ANTHROPIC_BASE_URL",
      "ANTHROPIC_MODEL",
      "CLAUDE_CODE_USE_BEDROCK",
      "CLAUDE_CODE_OAUTH_REFRESH_TOKEN",
    ]) {
      expect(env).not.toHaveProperty(name);
    }
  });

  it("carries a member's API key as ANTHROPIC_API_KEY and no oauth token beside it", () => {
    const { env } = memberEnv("api-key", "member-key");
    expect(env.ANTHROPIC_API_KEY).toBe("member-key");
    expect(env).not.toHaveProperty("CLAUDE_CODE_OAUTH_TOKEN");
  });

  it("points the CLI at the member's own empty directory, away from the machine's login", () => {
    const { env } = memberEnv("oauth-token", "member-oauth");
    expect(env.CLAUDE_CONFIG_DIR).toBe(MEMBER_DIR);
  });

  it("never reads the token saved from the onboarding popup", () => {
    const { readSaved } = memberEnv("oauth-token", "member-oauth");
    expect(readSaved).not.toHaveBeenCalled();
  });

  it("keeps what the CLI needs to start: the path, and the MCP tool timeout", () => {
    const { env } = memberEnv("oauth-token", "member-oauth");
    expect(env.PATH).toBe("/usr/bin");
    expect(env.MCP_TOOL_TIMEOUT).toBeDefined();
  });
});
