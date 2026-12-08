import { describe, expect, it, vi } from "vitest";
import { createMemberRunner } from "../../src/agent/member-runner.js";
import type { AgentRunner, RunnerContext } from "../../src/agent/runner.js";
import type { RunnerEvent } from "../../src/agent/runner-events.js";
import { MEMBER_CREDENTIAL_MISSING_MESSAGE } from "../../src/constants/analyst.js";
import { DEFAULT_SETTINGS } from "../../src/constants/settings.js";
import type { MemberAiCredential } from "../../src/protocol/messages.js";

const CLAUDE: MemberAiCredential = {
  provider: "claude",
  kind: "oauth-token",
  secret: "member-claude",
};
const CODEX: MemberAiCredential = {
  provider: "codex",
  accessToken: "member-codex",
  expiresAt: Date.now() + 60_000,
};

function fakeRunner(name: string, log: string[]): AgentRunner {
  return {
    start: async function* (): AsyncIterable<RunnerEvent> {
      log.push(`${name}:start`);
      yield { type: "done" };
    },
    interruptSession: () => undefined,
    disposeSession: () => {
      log.push(`${name}:disposeSession`);
      return Promise.resolve();
    },
    applySettings: () => undefined,
    refreshSession: () => undefined,
    dispose: () => Promise.resolve(),
  };
}

function build(unavailable?: string) {
  const log: string[] = [];
  const built: string[] = [];
  const credentials: MemberAiCredential[] = [];
  const runner = createMemberRunner({
    factories: {
      claude: () => {
        built.push("claude");
        return fakeRunner("claude", log);
      },
      codex: () => {
        built.push("codex");
        return fakeRunner("codex", log);
      },
    },
    settings: DEFAULT_SETTINGS,
    unavailableReason: () => unavailable,
    onCredential: (_conversationId, credential) => credentials.push(credential),
  });
  return { runner, log, built, credentials };
}

async function turn(
  runner: AgentRunner,
  conversationId: string,
  memberCredential: MemberAiCredential | undefined,
) {
  const ctx = {
    conversationId,
    hostProjectRoot: "/srv/project",
    getCurrentPage: () => ({ path: "/" }),
    memberCredential,
  } satisfies RunnerContext;
  const events: RunnerEvent[] = [];
  for await (const event of runner.start("hello", ctx)) events.push(event);
  return events;
}

describe("the runner of a member's turns", () => {
  it("runs each turn on the provider its credential names, whatever the stored setting says", async () => {
    const { runner, log, built } = build();
    await turn(runner, "a", CODEX);
    await turn(runner, "b", CLAUDE);
    expect(log).toEqual(["codex:start", "claude:start"]);
    expect(built).toEqual(["codex", "claude"]);
  });

  it("starts nothing for a turn without a credential, and builds no provider", async () => {
    const { runner, log, built } = build();
    await expect(turn(runner, "a", undefined)).rejects.toThrow(
      MEMBER_CREDENTIAL_MISSING_MESSAGE,
    );
    expect(log).toEqual([]);
    expect(built).toEqual([]);
  });

  it("closes the session the conversation had on the other provider when the member relinks", async () => {
    const { runner, log } = build();
    await turn(runner, "a", CLAUDE);
    await turn(runner, "a", CODEX);
    expect(log).toEqual([
      "claude:start",
      "claude:disposeSession",
      "codex:start",
    ]);
  });

  it("hands every turn's credential to the sidecar before it runs", async () => {
    const { runner, credentials } = build();
    await turn(runner, "a", CODEX);
    expect(credentials).toEqual([CODEX]);
  });

  it("fails a turn on a provider this install cannot drive instead of using another", async () => {
    const { runner, log } = build("not installed");
    const failure = vi.fn();
    await turn(runner, "a", CODEX).catch(failure);
    expect(failure).toHaveBeenCalled();
    expect(log).toEqual([]);
  });
});
