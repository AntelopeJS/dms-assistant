import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CHATGPT_ACCESS_TOKEN_PATH } from "../../src/constants/chatgpt.js";
import { MemberAiCredentialMsg } from "../../src/protocol/messages.js";
import { ACCESS_TOKEN_SECRET } from "../../src/providers/codex/chatgpt/http.js";
import { memberCodexTokens } from "../../src/providers/codex/chatgpt/member-tokens.js";
import { createHttpServer } from "../../src/server/http.js";
import {
  signedInRecord,
  signInForTests,
  useTemporaryConfigHome,
} from "../helpers/chatgpt-auth.js";

let restoreConfigHome: () => void;
let close: () => Promise<void>;
let base: string;

beforeEach(async () => {
  restoreConfigHome = useTemporaryConfigHome();
  await signInForTests();
  const { server, port } = await createHttpServer({
    clientToken: "unused",
    port: 0,
    hostProjectRoot: process.cwd(),
  });
  base = `http://127.0.0.1:${port}`;
  close = () => new Promise<void>((done) => server.close(() => done()));
});
afterEach(async () => {
  memberCodexTokens.forget("route-conversation");
  await close();
  restoreConfigHome();
});

function readToken(member?: string) {
  const url = new URL(CHATGPT_ACCESS_TOKEN_PATH, base);
  if (member !== undefined) url.searchParams.set("member", member);
  return fetch(url, {
    headers: { Authorization: `Bearer ${ACCESS_TOKEN_SECRET}` },
  });
}

describe("the access token route", () => {
  const machineToken = signedInRecord().tokens?.accessToken;

  it("answers a member's app-server with the member's token, never the machine's account", async () => {
    memberCodexTokens.set("route-conversation", {
      provider: "codex",
      accessToken: "member-chatgpt-token",
      expiresAt: Date.now() + 60_000,
    });
    const id = memberCodexTokens.idOf("route-conversation");
    const response = await readToken(id);
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toBe("member-chatgpt-token");
    expect(body).not.toBe(machineToken);
  });

  it("keeps the account id the backend sent with the token, which the frame schema must not drop", () => {
    const parsed = MemberAiCredentialMsg.parse({
      type: "member_ai_credential",
      credential: {
        provider: "codex",
        accessToken: "member-chatgpt-token",
        expiresAt: 1,
        accountId: "acct_123",
      },
    });
    if (parsed.credential?.provider !== "codex") throw new Error("not codex");
    memberCodexTokens.set("route-conversation", parsed.credential);
    const id = memberCodexTokens.idOf("route-conversation") ?? "";
    expect(memberCodexTokens.read(id)?.accountId).toBe("acct_123");
  });

  it("answers an id nobody was given with a refusal, not with the machine's token", async () => {
    const response = await readToken("guessed-id");
    expect(response.status).toBe(401);
    expect(await response.text()).not.toBe(machineToken);
  });

  it("refuses a member's expired token instead of serving it", async () => {
    memberCodexTokens.set("route-conversation", {
      provider: "codex",
      accessToken: "member-chatgpt-token",
      expiresAt: Date.now() - 1,
    });
    const response = await readToken(
      memberCodexTokens.idOf("route-conversation"),
    );
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("member-chatgpt-token");
  });

  it("serves the latest token the member sent under the id the app-server already holds", async () => {
    const credential = (accessToken: string) => ({
      provider: "codex" as const,
      accessToken,
      expiresAt: Date.now() + 60_000,
    });
    memberCodexTokens.set("route-conversation", credential("first"));
    const id = memberCodexTokens.idOf("route-conversation");
    memberCodexTokens.set("route-conversation", credential("second"));
    expect(memberCodexTokens.idOf("route-conversation")).toBe(id);
    expect(await (await readToken(id)).text()).toBe("second");
  });

  it("still serves the machine's account to an app-server that names no member", async () => {
    expect(await (await readToken()).text()).toBe(machineToken);
  });

  it("refuses a caller without the app-server secret, member id or not", async () => {
    memberCodexTokens.set("route-conversation", {
      provider: "codex",
      accessToken: "member-chatgpt-token",
      expiresAt: Date.now() + 60_000,
    });
    const id = memberCodexTokens.idOf("route-conversation") ?? "";
    const url = new URL(CHATGPT_ACCESS_TOKEN_PATH, base);
    url.searchParams.set("member", id);
    expect((await fetch(url)).status).toBe(401);
  });
});
