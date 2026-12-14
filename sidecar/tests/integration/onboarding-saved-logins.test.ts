import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CLAUDE_CREDENTIAL_ENV_VARS } from "../../src/constants/onboarding.js";
import { claudeAuthFile } from "../../src/providers/claude/credentials.js";
import { chatGptAuthFile } from "../../src/providers/codex/chatgpt/store.js";
import { createHttpServer } from "../../src/server/http.js";
import { createConversationStore } from "../../src/state/conversations.js";
import { createSettingsStore } from "../../src/state/settings-store.js";
import { createStore } from "../../src/state/store.js";

const CLIENT_TOKEN = "onboarding-saved-logins-credential";
const realFetch = globalThis.fetch;

const LoginsSchema = z.looseObject({
  logins: z.looseObject({
    claude: z.looseObject({
      status: z.string(),
      source: z.string().optional(),
      email: z.string().optional(),
      plan: z.string().optional(),
    }),
    codex: z.looseObject({
      status: z.string(),
      source: z.string().optional(),
      email: z.string().optional(),
    }),
  }),
});

/**
 * What an earlier version of the popup wrote on this machine: the token its Claude step saved, and
 * the ChatGPT account its Codex step signed in, whose access token has run out since (the store
 * refreshes it on use, never when the state is read).
 */
const SAVED_CLAUDE = {
  token: "sk-ant-oat01-saved-test-only",
  email: "owner@example.com",
  plan: "max",
  savedAt: "2026-05-01T09:00:00.000Z",
};
const SAVED_CHATGPT = {
  hostId: "urn:uuid:11111111-1111-4111-8111-111111111111",
  clientId: "oaiapp_earlier_version",
  subject: "user-earlier",
  email: "dev@example.com",
  savedAt: "2026-05-01T09:00:00.000Z",
  tokens: {
    accessToken: "chatgpt-access-earlier",
    refreshToken: "chatgpt-refresh-earlier",
    idToken: "chatgpt-id-earlier",
    expiresAt: Date.parse("2026-05-01T10:00:00.000Z"),
    scopes: ["openid", "chatgpt.tokens.use.direct"],
  },
};

async function writeSaved(
  file: string,
  record: typeof SAVED_CLAUDE | typeof SAVED_CHATGPT,
): Promise<void> {
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, JSON.stringify(record, null, 2));
}

describe("the logins an earlier version saved", () => {
  let directory: string;
  let fetchCalls: unknown[];
  let close: () => Promise<void>;
  let base: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "dms-assistant-saved-logins-"));
    vi.stubEnv("XDG_CONFIG_HOME", join(directory, "config"));
    vi.stubEnv("APPDATA", join(directory, "config"));
    vi.stubEnv("CLAUDE_CONFIG_DIR", join(directory, "no-claude-cli"));
    for (const name of CLAUDE_CREDENTIAL_ENV_VARS) vi.stubEnv(name, "");
    fetchCalls = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (...args: unknown[]) => {
        fetchCalls.push(args);
        throw new Error("the onboarding state must not call out");
      }),
    );
    const { server, port } = await createHttpServer({
      hostProjectRoot: process.cwd(),
      clientToken: CLIENT_TOKEN,
      port: 0,
      conversationStore: createConversationStore({
        store: createStore({ filePath: join(directory, "state.json") }),
      }),
      settingsStore: createSettingsStore({
        filePath: join(directory, "settings.json"),
      }),
      settingsApplier: { apply: () => undefined },
    });
    base = `http://127.0.0.1:${port}`;
    close = async () => {
      await new Promise<void>((done) => server.close(() => done()));
    };
  });

  afterEach(async () => {
    await close();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  });

  it("read back as signed in, from the saved token and the ChatGPT account, with no request to Anthropic or OpenAI (fails a reader that asks the provider whether a saved login still works, or that drops the file an earlier version wrote)", async () => {
    await writeSaved(claudeAuthFile(), SAVED_CLAUDE);
    await writeSaved(chatGptAuthFile(), SAVED_CHATGPT);

    const response = await realFetch(`${base}/onboarding`, {
      headers: { Authorization: `Bearer ${CLIENT_TOKEN}` },
    });
    const { logins } = LoginsSchema.parse(await response.json());

    expect(response.status).toBe(200);
    expect(logins.claude).toMatchObject({
      status: "signed-in",
      source: "saved",
      email: "owner@example.com",
      plan: "max",
    });
    expect(logins.codex).toMatchObject({
      status: "signed-in",
      source: "chatgpt",
      email: "dev@example.com",
    });
    expect(fetchCalls).toEqual([]);
  });

  it("read as signed out where nothing was saved, so the test above sees the files and not another login", async () => {
    const response = await realFetch(`${base}/onboarding`, {
      headers: { Authorization: `Bearer ${CLIENT_TOKEN}` },
    });
    const { logins } = LoginsSchema.parse(await response.json());
    expect(logins.claude.status).toBe("signed-out");
    expect(logins.codex.status).toBe("signed-out");
  });
});
