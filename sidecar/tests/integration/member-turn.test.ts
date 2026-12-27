import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type WebSocket from "ws";
import { MEMBER_CREDENTIAL_MISSING_MESSAGE } from "../../src/constants/analyst.js";
import { PROVIDER_UNAVAILABLE_REASONS } from "../../src/constants/providers.js";
import { writeAuthRecord } from "../../src/providers/codex/chatgpt/store.js";
import type { ProductionProfile } from "../../src/state/production-profile.js";
import { signedInRecord, signInForTests } from "../helpers/chatgpt-auth.js";
import {
  CODEX_FIXTURE,
  readClaudeTrace,
  traceClaudeInto,
} from "../helpers/provider-fixtures.js";
import {
  createCollector,
  isTerminal,
  openChat,
  sendHello,
  sendUserMessage,
  sendWire,
  startWsHarness,
  type WireCollector,
  type WsHarness,
} from "../helpers/ws-harness.js";

const SCRIPT = resolve(
  import.meta.dirname,
  "../fixtures/mock-claude/scripts/answer.json",
);
const WAIT_TIMEOUT_MS = 15_000;
const TEST_TIMEOUT_MS = 30_000;
const MACHINE_KEY = "machine-api-key";
const MEMBER_TOKEN = "member-oauth-token";

const MEMBER_PROFILE: ProductionProfile = {
  subscription: "member",
  provider: "claude",
  model: "claude-opus-5-5",
  thinking: "medium",
  requestTimeoutMinutes: 5,
  notifyRequests: true,
};

interface Chat {
  client: WebSocket;
  collector: WireCollector;
}

let harness: WsHarness | null = null;

afterEach(async () => {
  await harness?.close();
  harness = null;
  vi.unstubAllEnvs();
  delete process.env.MOCK_CLAUDE;
  delete process.env.MOCK_CLAUDE_SCRIPT;
  delete process.env.MOCK_CLAUDE_TRACE;
});

async function start(profile: ProductionProfile): Promise<WsHarness> {
  process.env.MOCK_CLAUDE = "1";
  process.env.MOCK_CLAUDE_SCRIPT = SCRIPT;
  vi.stubEnv("ANTHROPIC_API_KEY", MACHINE_KEY);
  vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", "machine-oauth-token");
  harness = await startWsHarness({
    provider: profile.provider,
    isDevelopment: false,
    productionProfile: profile,
  });
  return harness;
}

async function connect(port: number): Promise<Chat> {
  const client = await openChat(port);
  const collector = createCollector(client, WAIT_TIMEOUT_MS);
  sendWire(client, {
    type: "actor",
    userId: "ada",
    name: "Ada",
    tenantId: "default",
    isOwner: false,
    modes: ["analyst"],
  });
  return { client, collector };
}

async function traceFile(): Promise<string> {
  const file = join(await mkdtemp(join(tmpdir(), "member-trace-")), "trace");
  traceClaudeInto(file);
  return file;
}

async function runTurn(chat: Chat, conversationId: string) {
  const before = chat.collector.events.length;
  sendHello(chat.client, conversationId);
  sendUserMessage(chat.client, conversationId, "How many open orders?");
  return chat.collector.next(
    (e) =>
      isTerminal(e) &&
      e.conversationId === conversationId &&
      chat.collector.events.indexOf(e) >= before,
  );
}

describe("a turn on a member's own subscription", () => {
  it(
    "is refused with the link-your-subscription code when the backend sent no credential, and no agent starts",
    async () => {
      const { port } = await start(MEMBER_PROFILE);
      const trace = await traceFile();
      const chat = await connect(port);
      const end = await runTurn(chat, "c-none");
      expect(end).toMatchObject({
        type: "run_error",
        code: "member_credential_missing",
        error: MEMBER_CREDENTIAL_MISSING_MESSAGE,
      });
      expect(readClaudeTrace(trace)).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "is refused the same way when the member linked none (a null credential), whatever the machine holds",
    async () => {
      const { port } = await start(MEMBER_PROFILE);
      const trace = await traceFile();
      const chat = await connect(port);
      sendWire(chat.client, { type: "member_ai_credential", credential: null });
      const end = await runTurn(chat, "c-null");
      expect(end).toMatchObject({
        type: "run_error",
        code: "member_credential_missing",
      });
      expect(readClaudeTrace(trace)).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "never selects an ACP agent: a credential frame naming one is dropped and the turn is refused",
    async () => {
      const { port } = await start(MEMBER_PROFILE);
      const trace = await traceFile();
      const chat = await connect(port);
      sendWire(chat.client, {
        type: "member_ai_credential",
        credential: { provider: "gemini", kind: "api-key", secret: "x" },
      });
      const end = await runTurn(chat, "c-acp");
      expect(end).toMatchObject({
        type: "run_error",
        code: "member_credential_missing",
      });
      expect(readClaudeTrace(trace)).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "starts Claude on the member's token with none of the machine's credentials, and in a config directory of its own",
    async () => {
      const { port, tmpDir } = await start(MEMBER_PROFILE);
      const trace = await traceFile();
      const chat = await connect(port);
      sendWire(chat.client, {
        type: "member_ai_credential",
        credential: {
          provider: "claude",
          kind: "oauth-token",
          secret: MEMBER_TOKEN,
        },
      });
      expect((await runTurn(chat, "c-member")).type).toBe("run_done");
      const [session] = readClaudeTrace(trace).filter(
        (e) => e.kind === "session",
      );
      expect(session?.env?.CLAUDE_CODE_OAUTH_TOKEN).toBe(MEMBER_TOKEN);
      expect(Object.values(session?.env ?? {})).not.toContain(MACHINE_KEY);
      expect(session?.env).not.toHaveProperty("ANTHROPIC_API_KEY");
      const configDir = session?.env?.CLAUDE_CONFIG_DIR ?? "";
      expect(configDir.startsWith(tmpDir)).toBe(true);
      expect(await readdir(configDir)).toEqual(["projects"]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "opens a new Claude session when the member's token changes, not a session on the old one",
    async () => {
      const { port } = await start(MEMBER_PROFILE);
      const trace = await traceFile();
      const chat = await connect(port);
      for (const secret of ["first-token", "second-token"]) {
        sendWire(chat.client, {
          type: "member_ai_credential",
          credential: { provider: "claude", kind: "oauth-token", secret },
        });
        await runTurn(chat, "c-rotate");
      }
      const tokens = readClaudeTrace(trace)
        .filter((e) => e.kind === "session")
        .map((e) => e.env?.CLAUDE_CODE_OAUTH_TOKEN);
      expect(tokens).toEqual(["first-token", "second-token"]);
    },
    TEST_TIMEOUT_MS,
  );
});

describe("a member's conversation when their token changes", () => {
  it(
    "resumes, and only on a session of that conversation (fails a lookup in the sidecar's config directory)",
    async () => {
      const { port } = await start(MEMBER_PROFILE);
      const trace = await traceFile();
      const chat = await connect(port);
      const turns = [
        { secret: "first-token", conversationId: "c-memory" },
        { secret: "second-token", conversationId: "c-memory" },
        { secret: "second-token", conversationId: "c-other" },
      ];
      for (const { secret, conversationId } of turns) {
        sendWire(chat.client, {
          type: "member_ai_credential",
          credential: { provider: "claude", kind: "oauth-token", secret },
        });
        await runTurn(chat, conversationId);
      }
      const sessions = readClaudeTrace(trace).filter(
        (e) => e.kind === "session",
      );
      expect(sessions.map((e) => e.resume)).toEqual([
        undefined,
        expect.any(String),
        undefined,
      ]);
    },
    TEST_TIMEOUT_MS,
  );
});

describe("a Codex turn on a server without a ChatGPT sign-in", () => {
  afterEach(async () => {
    CODEX_FIXTURE.reset();
    await signInForTests();
  });

  async function chatWithoutServerSignIn(
    profile: ProductionProfile,
  ): Promise<Chat> {
    CODEX_FIXTURE.use("simple");
    const { port } = await start(profile);
    await writeAuthRecord({ hostId: signedInRecord().hostId });
    return connect(port);
  }

  function linkCodex(chat: Chat): void {
    sendWire(chat.client, {
      type: "member_ai_credential",
      credential: {
        provider: "codex",
        accessToken: "member-chatgpt-token",
        expiresAt: Date.now() + 3_600_000,
      },
    });
  }

  it(
    "runs on the member's own subscription (fails a check of the machine's sign-in for a member's turn)",
    async () => {
      const chat = await chatWithoutServerSignIn(MEMBER_PROFILE);
      linkCodex(chat);
      expect(await runTurn(chat, "c-codex")).toMatchObject({
        type: "run_done",
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "is refused to a member who linked none (fails a sign-in check dropped for every turn of the mode)",
    async () => {
      const chat = await chatWithoutServerSignIn(MEMBER_PROFILE);
      expect(await runTurn(chat, "c-codex-none")).toMatchObject({
        type: "run_error",
        code: "member_credential_missing",
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "is refused under the server's subscription, whatever the member linked (fails a sign-in check dropped in production)",
    async () => {
      const chat = await chatWithoutServerSignIn({
        ...MEMBER_PROFILE,
        subscription: "server",
        provider: "codex",
      });
      linkCodex(chat);
      const end = await runTurn(chat, "c-codex-server");
      expect(end.type).toBe("run_error");
      expect(end.error).toContain(
        PROVIDER_UNAVAILABLE_REASONS.CODEX_NOT_SIGNED_IN,
      );
    },
    TEST_TIMEOUT_MS,
  );
});

describe("a turn on the server's subscription", () => {
  it(
    "ignores a member credential the backend sent and runs on the machine's",
    async () => {
      const { port } = await start({
        ...MEMBER_PROFILE,
        subscription: "server",
      });
      const trace = await traceFile();
      const chat = await connect(port);
      sendWire(chat.client, {
        type: "member_ai_credential",
        credential: {
          provider: "claude",
          kind: "oauth-token",
          secret: MEMBER_TOKEN,
        },
      });
      expect((await runTurn(chat, "c-server")).type).toBe("run_done");
      const [session] = readClaudeTrace(trace).filter(
        (e) => e.kind === "session",
      );
      expect(session?.env?.ANTHROPIC_API_KEY).toBe(MACHINE_KEY);
      expect(Object.values(session?.env ?? {})).not.toContain(MEMBER_TOKEN);
    },
    TEST_TIMEOUT_MS,
  );
});
