import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type WebSocket from "ws";
import { z } from "zod";
import {
  ACP_AGENT_NAMES,
  ACP_AGENTS,
  type AcpAgentName,
} from "../../src/constants/acp-agents.js";
import { ACP_STOP_REASON_MESSAGES } from "../../src/constants/acp.js";
import { acpSignInOf } from "../../src/providers/acp/sign-in.js";
import { PERMISSION_DECISIONS } from "../../src/constants/permissions.js";
import {
  ACP_LATE_PING_ID,
  acpCompacts,
  acpRefusesLoad,
  acpSendsLateUpdate,
  acpSignedOut,
  acpStopsWith,
  readAcpTrace,
  resetMockAcp,
  sentTo,
  traceAcpInto,
  useMockAcp,
  waitsForPermission,
} from "../helpers/acp-fixtures.js";
import { startFakeReloadHost } from "../helpers/fake-reload-host.js";
import {
  answerPermission,
  callApi,
  createCollector,
  interruptTurn,
  openChat,
  sendHello,
  sendUserMessage,
  startWsHarness,
  type WireCollector,
  type WsHarness,
} from "../helpers/ws-harness.js";

const CONVERSATION_ID = "conv-acp-session";
const WAIT_TIMEOUT_MS = 20_000;
const TEST_TIMEOUT_MS = 40_000;
/** How long the held reloads may take to be released once the agent names a call that reads the app. */
const RELEASE_TIMEOUT_MS = 2_000;
const HISTORY_TEXT = "history replayed by session/load";
const LATE_TEXT = "a late word from the agent";
/** The id the stub gives the first session it opens: the one a restarted sidecar must ask to reopen. */
const FIRST_SESSION_ID = "acp-session-1";
const TRACE_FILE = "acp-trace.jsonl";

interface Session {
  harness: WsHarness;
  client: WebSocket;
  collector: WireCollector;
  trace: string;
}

let sessions: Session[] = [];

/** A chat on a sidecar over a fresh project, or over the files of an earlier sidecar. */
async function open(agent: AcpAgentName, resumeDir?: string): Promise<Session> {
  useMockAcp();
  const harness = await startWsHarness({
    provider: agent,
    withProject: true,
    resumeDir,
  });
  const trace = join(harness.tmpDir, TRACE_FILE);
  traceAcpInto(trace);
  const client = await openChat(harness.port);
  const collector = createCollector(client, WAIT_TIMEOUT_MS);
  sendHello(client, CONVERSATION_ID);
  const session = { harness, client, collector, trace };
  sessions.push(session);
  return session;
}

afterEach(async () => {
  const newestFirst = sessions.reverse();
  sessions = [];
  try {
    for (const session of newestFirst) {
      session.client.close();
      await session.harness.close();
    }
  } finally {
    resetMockAcp();
  }
});

/** The ids the stub gives its own requests, which the sidecar answers. */
const AgentRequestId = z.string().startsWith("agent-");

const PromptParams = z.object({
  prompt: z.array(
    z.looseObject({ type: z.string(), text: z.string().optional() }),
  ),
});

const OpenParams = z.object({
  sessionId: z.string().optional(),
  cwd: z.string(),
  mcpServers: z.array(
    z.looseObject({
      name: z.string(),
      type: z.string().optional(),
      url: z.string().optional(),
      args: z.array(z.string()).optional(),
      headers: z
        .array(z.object({ name: z.string(), value: z.string() }))
        .optional(),
    }),
  ),
});

/**
 * The end of the turn the person just sent, whichever way it ended, once the
 * sidecar is done with it: the `usage` event follows the checkpoint the turn
 * takes after it, and a sidecar stopped before that would be pulled from under
 * its own repository.
 */
async function turnEnd(session: Session, seen: ReadonlySet<unknown>) {
  const end = await session.collector.next(
    (e) => (e.type === "run_done" || e.type === "run_error") && !seen.has(e),
  );
  await session.collector.next((e) => e.type === "usage" && !seen.has(e));
  return end;
}

/** Runs a turn to its end, answering the agent's permission request when it makes one. */
async function runTurn(session: Session, agent: AcpAgentName, request: string) {
  const { client, collector } = session;
  const seen = new Set(collector.events);
  sendUserMessage(client, CONVERSATION_ID, request);
  if (waitsForPermission(agent)) {
    const prompt = await collector.next(
      (e) => e.type === "permission_request" && !seen.has(e),
    );
    answerPermission(client, prompt, PERMISSION_DECISIONS.ALLOW_ONCE);
  }
  return turnEnd(session, seen);
}

function promptTexts(trace: string): string[][] {
  return sentTo(readAcpTrace(trace), "session/prompt").map((entry) =>
    PromptParams.parse(entry.frame.params).prompt.map(
      (block) => block.text ?? "",
    ),
  );
}

describe.each(ACP_AGENT_NAMES)("an ACP session on %s", (agent) => {
  it(
    "starts the DMS over stdio and the chat's tools over HTTP, in the project root (fails a provider that leaves the agent without the DMS or the chat's tools)",
    async () => {
      const session = await open(agent);
      await runTurn(session, agent, "First");
      const frames = readAcpTrace(session.trace);
      const opened = OpenParams.parse(
        sentTo(frames, "session/new")[0]?.frame.params,
      );
      expect(opened.cwd).toBe(session.harness.projectRoot);
      const servers = new Map(
        opened.mcpServers.map((server) => [server.name, server]),
      );
      expect(servers.get("dms")?.args).toContain("--access=full");
      expect(servers.get("dms-assistant")).toMatchObject({
        type: "http",
        url: `http://127.0.0.1:${session.harness.port}/mcp`,
      });
      expect(servers.get("dms-assistant")?.headers?.[0]?.value).toMatch(
        /^Bearer \S+/,
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "sends the project prompt first, once, and the request after it (fails a provider that repeats the prompt on every turn, or leaves it out)",
    async () => {
      const session = await open(agent);
      await runTurn(session, agent, "First");
      await runTurn(session, agent, "Second");
      const [first, second] = promptTexts(session.trace);
      expect(first).toHaveLength(2);
      expect(first?.[0]).toContain(session.harness.projectRoot);
      expect(first?.[1]).toContain("First");
      expect(second).toHaveLength(1);
      expect(second?.[0]).toContain("Second");
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "sends the project prompt again after the agent compacted the conversation, which is when it may have lost it (fails a provider that sends the project prompt only once per session)",
    async () => {
      acpCompacts();
      const session = await open(agent);
      await runTurn(session, agent, "First");
      await runTurn(session, agent, "Second");
      const [first, second] = promptTexts(session.trace);
      expect(first).toHaveLength(2);
      expect(second).toHaveLength(2);
      expect(second?.[0]).toBe(first?.[0]);
      expect(second?.[1]).toContain("Second");
    },
    TEST_TIMEOUT_MS,
  );

  it.each(Object.entries(ACP_STOP_REASON_MESSAGES))(
    "ends the turn with the agent's own reason when it stops on %s (fails a provider that reports every stop as a finished turn)",
    async (stopReason, message) => {
      acpStopsWith(stopReason);
      const session = await open(agent);
      const end = await runTurn(session, agent, "First");
      expect(end.type).toBe("run_error");
      expect(end.error).toBe(`${ACP_AGENTS[agent].label} ${message}`);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "fails the turn with the sign-in command when the agent has no sign-in, and offers the agent no more until a check finds it signed in",
    async () => {
      acpSignedOut(agent);
      const session = await open(agent);
      const seen = new Set(session.collector.events);
      sendUserMessage(session.client, CONVERSATION_ID, "Hello");
      const failure = await turnEnd(session, seen);
      expect(failure.type).toBe("run_error");
      expect(String(failure.error)).toContain(
        `Run \`${ACP_AGENTS[agent].signInCommand}\` in a terminal`,
      );
      expect(String(failure.error)).toContain(ACP_AGENTS[agent].label);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "reopens the saved session after a restart and does not show the history the agent replays (fails a provider that starts a new session after a restart, or shows the replayed history as the turn)",
    async () => {
      const first = await open(agent);
      await runTurn(first, agent, "First");
      await first.harness.stop();
      first.client.close();
      const second = await open(agent, first.harness.tmpDir);
      const done = await runTurn(second, agent, "Second");
      expect(done.type).toBe("run_done");
      const loads = sentTo(readAcpTrace(second.trace), "session/load");
      expect(loads).toHaveLength(1);
      const reopened = OpenParams.parse(loads[0]?.frame.params);
      expect(reopened.cwd).toBe(second.harness.projectRoot);
      expect(reopened.sessionId).toBe(FIRST_SESSION_ID);
      const shown = JSON.stringify(second.collector.events);
      expect(shown).not.toContain(HISTORY_TEXT);
    },
    TEST_TIMEOUT_MS,
  );
});

describe.each(ACP_AGENT_NAMES)(
  "an ACP session between turns on %s",
  (agent) => {
    it(
      "drops what the agent sends after a turn's answer, so it never shows in the next turn (fails a provider that buffers the updates between two turns and hands them to the next)",
      async () => {
        acpSendsLateUpdate(LATE_TEXT);
        const session = await open(agent);
        await runTurn(session, agent, "First");
        await vi.waitFor(
          () =>
            expect(
              readAcpTrace(session.trace).some(
                (entry) =>
                  entry.dir === "in" &&
                  entry.frame.method === undefined &&
                  entry.frame.id === ACP_LATE_PING_ID,
              ),
            ).toBe(true),
          { timeout: RELEASE_TIMEOUT_MS },
        );
        const seen = new Set(session.collector.events);
        await runTurn(session, agent, "Second");
        const shown = session.collector.events.filter((e) => !seen.has(e));
        expect(JSON.stringify(shown)).not.toContain(LATE_TEXT);
      },
      TEST_TIMEOUT_MS,
    );
  },
);

describe.each(ACP_AGENT_NAMES.filter(waitsForPermission))(
  "stopping an ACP turn on %s",
  (agent) => {
    it(
      "cancels the session, answers the pending request as cancelled and leaves the file unwritten (fails a provider that ignores Stop while the agent waits on a permission)",
      async () => {
        const session = await open(agent);
        const { client, collector } = session;
        sendUserMessage(client, CONVERSATION_ID, "Create the note");
        await collector.next((e) => e.type === "permission_request");
        interruptTurn(client, CONVERSATION_ID);
        const end = await turnEnd(session, new Set());
        expect(end.type).toBe("run_done");
        const frames = readAcpTrace(session.trace);
        expect(sentTo(frames, "session/cancel")).toHaveLength(1);
        const answers = frames.filter(
          (entry) =>
            entry.dir === "in" &&
            entry.frame.method === undefined &&
            AgentRequestId.safeParse(entry.frame.id).success,
        );
        expect(JSON.stringify(answers.map((entry) => entry.frame))).toContain(
          "cancelled",
        );
      },
      TEST_TIMEOUT_MS,
    );
  },
);

describe("a saved session an ACP agent refuses to reopen for its sign-in", () => {
  async function restarted(): Promise<Session> {
    const first = await open("gemini");
    await runTurn(first, "gemini", "First");
    await first.harness.stop();
    first.client.close();
    return open("gemini", first.harness.tmpDir);
  }

  it(
    "gives way to a new one when the agent starts one, and the agent stays signed in (fails a provider that takes the refusal for a sign-out, so every turn after a restart fails)",
    async () => {
      const second = await restarted();
      acpRefusesLoad();
      const { client, collector } = second;
      const seen = new Set(collector.events);
      sendUserMessage(client, CONVERSATION_ID, "Second");
      const first = await collector.next(
        (e) =>
          (e.type === "permission_request" || e.type === "run_error") &&
          !seen.has(e),
      );
      expect(first.type).toBe("permission_request");
      answerPermission(client, first, PERMISSION_DECISIONS.ALLOW_ONCE);
      expect((await turnEnd(second, seen)).type).toBe("run_done");
      const frames = readAcpTrace(second.trace);
      expect(sentTo(frames, "session/load")).toHaveLength(1);
      expect(acpSignInOf("gemini")).toBe("signed-in");
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "is kept when the agent starts none either, and the turn says to sign in (fails a provider that forgets the session of a signed-out agent)",
    async () => {
      const second = await restarted();
      acpSignedOut("gemini");
      const seen = new Set(second.collector.events);
      sendUserMessage(second.client, CONVERSATION_ID, "Second");
      const end = await turnEnd(second, seen);
      expect(String(end.error)).toContain("in a terminal to sign in");
      expect(acpSignInOf("gemini")).toBe("signed-out");
      expect(
        second.harness.conversationStore.get(CONVERSATION_ID)?.savedSession?.id,
      ).toBe(FIRST_SESSION_ID);
    },
    TEST_TIMEOUT_MS,
  );
});

describe("a call that reads the running app on an ACP agent", () => {
  it(
    "releases the reloads the turn holds as soon as the agent names the call, before it runs (fails a provider that releases them only when the agent asks permission for the call)",
    async () => {
      const session = await open("opencode");
      const host = await startFakeReloadHost(session.harness.port);
      const { client, collector } = session;
      const seen = new Set(collector.events);
      sendUserMessage(client, CONVERSATION_ID, "Verify the page");
      const prompt = await collector.next(
        (e) => e.type === "permission_request" && !seen.has(e),
      );
      await vi.waitFor(() => expect(host.watcher.held).toBe(false), {
        timeout: RELEASE_TIMEOUT_MS,
      });
      answerPermission(client, prompt, PERMISSION_DECISIONS.ALLOW_ONCE);
      await turnEnd(session, seen);
      host.socket.close();
    },
    TEST_TIMEOUT_MS,
  );
});

describe("a sign-in check of an ACP agent", () => {
  it("tells the open chats what it found, so a greyed-out agent is not offered until it is signed in (fails a check that updates only the route's answer)", async () => {
    const session = await open("gemini");
    acpSignedOut("gemini");
    const response = await callApi(
      session.harness.port,
      "/onboarding/acp-check",
      { method: "POST", body: JSON.stringify({ provider: "gemini" }) },
    );
    expect(response.status).toBe(200);
    const update = await session.collector.next(
      (e) =>
        e.type === "settings_update" &&
        JSON.stringify(e.providers).includes("acp_not_signed_in"),
    );
    expect(update.type).toBe("settings_update");
  });
});

describe("a turn on a signed-out ACP agent", () => {
  it(
    "tells the open chats that the agent cannot run, so the chat greys it out at once (fails a turn that records the sign-out without telling the chats)",
    async () => {
      acpSignedOut("gemini");
      const session = await open("gemini");
      const seen = new Set(session.collector.events);
      sendUserMessage(session.client, CONVERSATION_ID, "Create the note");
      const update = await session.collector.next(
        (e) =>
          e.type === "settings_update" &&
          !seen.has(e) &&
          JSON.stringify(e.providers).includes("acp_not_signed_in"),
      );
      expect(update.type).toBe("settings_update");
    },
    TEST_TIMEOUT_MS,
  );
});
