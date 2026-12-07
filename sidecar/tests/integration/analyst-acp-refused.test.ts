import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { ACP_AGENT_NAMES } from "../../src/constants/acp-agents.js";
import { ANALYST_NATIVE_ONLY_REASON } from "../../src/constants/analyst.js";
import {
  readAcpTrace,
  resetMockAcp,
  traceAcpInto,
  useMockAcp,
} from "../helpers/acp-fixtures.js";
import {
  createCollector,
  isTerminal,
  openChat,
  sendHello,
  sendUserMessage,
  sendWire,
  startWsHarness,
  type WsHarness,
} from "../helpers/ws-harness.js";

const WAIT_TIMEOUT_MS = 15_000;
const TEST_TIMEOUT_MS = 30_000;
const CONVERSATION = "c-analyst-acp";

let harness: WsHarness | null = null;
let traceDir: string | null = null;

afterEach(async () => {
  await harness?.close();
  harness = null;
  resetMockAcp();
  if (traceDir !== null) await rm(traceDir, { recursive: true, force: true });
  traceDir = null;
});

describe.each(ACP_AGENT_NAMES)("Analyst with %s selected", (agent) => {
  it(
    "fails the turn with the reason and never starts the agent (fails an Analyst turn handed to an agent whose own tools read the project's files)",
    async () => {
      useMockAcp();
      traceDir = await mkdtemp(join(tmpdir(), "analyst-acp-trace-"));
      const trace = join(traceDir, "trace.jsonl");
      traceAcpInto(trace);
      harness = await startWsHarness({ provider: agent, isDevelopment: false });
      const client = await openChat(harness.port);
      const collector = createCollector(client, WAIT_TIMEOUT_MS);
      sendWire(client, {
        type: "actor",
        userId: "member",
        name: "member",
        tenantId: "default",
        isOwner: false,
        modes: ["analyst"],
      });
      sendHello(client, CONVERSATION);
      sendUserMessage(client, CONVERSATION, "How many open orders?");
      const end = await collector.next(
        (e) => isTerminal(e) && e.conversationId === CONVERSATION,
      );
      client.close();

      expect(end.type).toBe("run_error");
      expect(z.string().parse(end.error)).toContain(ANALYST_NATIVE_ONLY_REASON);
      expect(readAcpTrace(trace)).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
