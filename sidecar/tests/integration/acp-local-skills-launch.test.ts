import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type WebSocket from "ws";
import { ACP_HOMES_DIR_NAME } from "../../src/constants/acp.js";
import type { AcpAgentName } from "../../src/constants/acp-agents.js";
import { checkAcpAgent } from "../../src/providers/acp/check.js";
import { machineConfigDir } from "../../src/state/machine-config-dir.js";
import {
  resetMockAcp,
  useMockAcp,
  waitsForPermission,
} from "../helpers/acp-fixtures.js";
import { PERMISSION_DECISIONS } from "../../src/constants/permissions.js";
import {
  answerPermission,
  createCollector,
  openChat,
  sendHello,
  sendUserMessage,
  startWsHarness,
  type WsHarness,
} from "../helpers/ws-harness.js";

const CONVERSATION_ID = "conv-acp-local-skills";
const WAIT_TIMEOUT_MS = 20_000;
const TEST_TIMEOUT_MS = 40_000;
/** The agents that start on a folder of the sidecar's when local skills are off. */
const FOLDER_AGENTS = ["gemini", "copilot"] as const satisfies AcpAgentName[];

let harness: WsHarness | undefined;
let client: WebSocket | undefined;
let project: string | undefined;

afterEach(async () => {
  client?.close();
  client = undefined;
  await harness?.close();
  harness = undefined;
  resetMockAcp();
  if (project !== undefined) {
    await rm(project, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
    project = undefined;
  }
});

async function linkedFolders(agent: AcpAgentName): Promise<string[]> {
  return readdir(
    path.join(machineConfigDir(), ACP_HOMES_DIR_NAME, agent),
  ).catch(() => []);
}

async function runFirstTurn(
  agent: AcpAgentName,
  allowLocalSkills: boolean,
): Promise<void> {
  useMockAcp();
  harness = await startWsHarness({
    provider: agent,
    withProject: true,
    settings: { allowLocalSkills },
  });
  client = await openChat(harness.port);
  const collector = createCollector(client, WAIT_TIMEOUT_MS);
  sendHello(client, CONVERSATION_ID);
  sendUserMessage(client, CONVERSATION_ID, "First");
  if (waitsForPermission(agent)) {
    const prompt = await collector.next((e) => e.type === "permission_request");
    answerPermission(client, prompt, PERMISSION_DECISIONS.ALLOW_ONCE);
  }
  await collector.next((e) => e.type === "run_done" || e.type === "run_error");
}

describe.each(FOLDER_AGENTS)("the %s agent's launch", (agent) => {
  it(
    "starts a session on a linked folder with Machine-local skills off (fails a provider that starts the agent on its own folders whatever the setting says)",
    async () => {
      const before = await linkedFolders(agent);
      await runFirstTurn(agent, false);
      expect(await linkedFolders(agent)).toHaveLength(before.length + 1);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "starts a session on the agent's own folders with Machine-local skills on (fails a provider that links a folder whatever the setting says)",
    async () => {
      const before = await linkedFolders(agent);
      await runFirstTurn(agent, true);
      expect(await linkedFolders(agent)).toHaveLength(before.length);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "starts the sign-in check on a linked folder too, as a session does (fails a check that sees another sign-in than a session)",
    async () => {
      useMockAcp();
      project = await mkdtemp(path.join(tmpdir(), "dms-assistant-acp-check-"));
      const before = await linkedFolders(agent);
      await checkAcpAgent(agent, {
        hostProjectRoot: project,
        allowLocalSkills: false,
      });
      expect(await linkedFolders(agent)).toHaveLength(before.length + 1);
      await checkAcpAgent(agent, {
        hostProjectRoot: project,
        allowLocalSkills: true,
      });
      expect(await linkedFolders(agent)).toHaveLength(before.length + 1);
    },
    TEST_TIMEOUT_MS,
  );
});
