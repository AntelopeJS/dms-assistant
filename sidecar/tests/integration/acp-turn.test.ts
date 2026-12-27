import { access, readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type WebSocket from "ws";
import { z } from "zod";
import {
  ACP_AGENT_NAMES,
  type AcpAgentName,
} from "../../src/constants/acp-agents.js";
import { PERMISSION_DECISIONS } from "../../src/constants/permissions.js";
import { ToolItemSchema } from "../../src/protocol/tool-items.js";
import {
  ACP_NOTE_CONTENT,
  ACP_NOTE_PATH,
  recordedTurns,
  resetMockAcp,
  useMockAcp,
  waitsForPermission,
} from "../helpers/acp-fixtures.js";
import {
  answerPermission,
  createCollector,
  openChat,
  requireValue,
  sendHello,
  sendUserMessage,
  sendWire,
  startWsHarness,
  type WireCollector,
  type WsHarness,
} from "../helpers/ws-harness.js";

const CONVERSATION_ID = "conv-acp-turn";
const REQUEST = "Create the note";
const WAIT_TIMEOUT_MS = 20_000;
const TEST_TIMEOUT_MS = 40_000;

const RecordedUsage = z.object({
  usage: z.object({
    totalTokens: z.number(),
    cachedReadTokens: z.number().default(0),
  }),
});

/** The tokens the agent's recorded turn reports, as the chat shows them: what the prompt's answer carries. */
function recordedUsage(agent: AcpAgentName) {
  const turn = recordedTurns(agent).at(-1);
  const { usage } = RecordedUsage.parse(turn?.result);
  return {
    totalTokens: usage.totalTokens,
    cacheReadTokens: usage.cachedReadTokens,
  };
}

/** Every file of the project's work tree, as the shadow repository sees it: the project's own state is not one. */
async function filesOf(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    .filter((file) => !file.startsWith("node_modules"))
    .sort();
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

interface Session {
  harness: WsHarness;
  client: WebSocket;
  collector: WireCollector;
  note: string;
}

let session: Session | undefined;

async function open(agent: AcpAgentName): Promise<Session> {
  useMockAcp();
  const harness = await startWsHarness({ provider: agent, withProject: true });
  const client = await openChat(harness.port);
  const collector = createCollector(client, WAIT_TIMEOUT_MS);
  sendHello(client, CONVERSATION_ID);
  return {
    harness,
    client,
    collector,
    note: join(harness.projectRoot, ACP_NOTE_PATH),
  };
}

afterEach(async () => {
  session?.client.close();
  await session?.harness.close();
  session = undefined;
  resetMockAcp();
});

describe.each(ACP_AGENT_NAMES)("an ACP turn on %s", (agent) => {
  it(
    "records the agent's edit as one change set that lists the file, and undo restores the tree (fails a provider whose edits are not in the turn's checkpoint, whose permission does not hold the write, or whose undo leaves the file)",
    async () => {
      session = await open(agent);
      const { harness, client, collector, note } = session;
      const before = await filesOf(harness.projectRoot);
      sendUserMessage(client, CONVERSATION_ID, REQUEST);

      if (waitsForPermission(agent)) {
        const prompt = await collector.next(
          (e) => e.type === "permission_request",
        );
        const item = ToolItemSchema.parse(prompt.item);
        expect(item.type).toBe("file_change");
        expect(JSON.stringify(item)).toContain(ACP_NOTE_PATH);
        expect(await exists(note)).toBe(false);
        answerPermission(client, prompt, PERMISSION_DECISIONS.ALLOW_ONCE);
      }

      const changeSetEvent = await collector.next(
        (e) => e.type === "change_set",
      );
      const changeSet = requireValue(changeSetEvent.changeSet);
      expect(changeSet).toMatchObject({
        number: 1,
        title: REQUEST,
        agent,
        scope: "vibe",
        state: "applied",
      });
      expect(JSON.stringify(changeSet)).toContain(ACP_NOTE_PATH);
      await collector.next((e) => e.type === "run_done");
      const usage = await collector.next((e) => e.type === "usage");
      expect(usage).toMatchObject(recordedUsage(agent));
      expect(await readFile(note, "utf8")).toBe(ACP_NOTE_CONTENT);
      const sets = requireValue(
        harness.bridge.services,
      ).checkpoints.forConversation(CONVERSATION_ID);
      expect(sets).toHaveLength(1);
      expect(sets[0]?.files.map((file) => file.path)).toEqual([ACP_NOTE_PATH]);

      sendWire(client, {
        type: "change_set_action",
        conversationId: CONVERSATION_ID,
        changeSetId: String(changeSet.id),
        action: "undo",
      });
      await collector.next(
        (e) =>
          e.type === "change_set" &&
          JSON.stringify(e.changeSet).includes('"state":"undone"'),
      );
      expect(await exists(note)).toBe(false);
      expect(await filesOf(harness.projectRoot)).toEqual(before);
    },
    TEST_TIMEOUT_MS,
  );
});

describe.each(ACP_AGENT_NAMES)("the answer of a turn on %s", (agent) => {
  it(
    "is in the history as it was streamed, once (fails a provider that only streams it, so the answer is gone after a reload)",
    async () => {
      session = await open(agent);
      const { client, collector, harness } = session;
      sendUserMessage(client, CONVERSATION_ID, REQUEST);
      if (waitsForPermission(agent)) {
        const prompt = await collector.next(
          (e) => e.type === "permission_request",
        );
        answerPermission(client, prompt, PERMISSION_DECISIONS.ALLOW_ONCE);
      }
      await collector.next((e) => e.type === "run_done");
      const streamed = collector.events
        .filter((e) => e.type === "assistant_message_chunk")
        .map((e) => e.text)
        .join("");
      const stored = requireValue(
        harness.bridge.services,
      ).conversationStore.get(CONVERSATION_ID);
      const answers = requireValue(stored ?? undefined).messages.filter(
        ({ role }) => role === "assistant",
      );
      expect(streamed).not.toBe("");
      expect(answers.map(({ content }) => content).join("")).toBe(streamed);
    },
    TEST_TIMEOUT_MS,
  );
});

describe.each(ACP_AGENT_NAMES.filter(waitsForPermission))(
  "a refused edit on %s",
  (agent) => {
    it(
      "leaves the tree as it was, and the turn still ends (fails a provider that writes after a refusal, or never ends the turn)",
      async () => {
        session = await open(agent);
        const { client, collector, note, harness } = session;
        sendUserMessage(client, CONVERSATION_ID, REQUEST);
        const prompt = await collector.next(
          (e) => e.type === "permission_request",
        );
        answerPermission(client, prompt, PERMISSION_DECISIONS.DENY);
        await collector.next((e) => e.type === "run_done");
        await collector.next((e) => e.type === "usage");
        expect(await exists(note)).toBe(false);
        expect(
          requireValue(harness.bridge.services).checkpoints.forConversation(
            CONVERSATION_ID,
          ),
        ).toEqual([]);
      },
      TEST_TIMEOUT_MS,
    );
  },
);
