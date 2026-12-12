import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { codexHomeFor } from "../../src/providers/codex/home.js";
import { CLAUDE_FIXTURE } from "../helpers/provider-fixtures.js";
import {
  callApi,
  STATE_FILE,
  startWsHarness,
  type WsHarness,
} from "../helpers/ws-harness.js";

const CAMILLE = "u-camille";
const DANA = "u-dana";
const CAMILLE_CONVERSATION = "conv-camille";
const CAMILLE_SET_ASIDE = "conv-camille-set-aside";
const DANA_CONVERSATION = "conv-dana";
const DANA_SET_ASIDE = "conv-dana-set-aside";
const PROVIDER_STATE_DIR = ".state";
const CODEX_TRANSCRIPT = "rollout.jsonl";

const ErasedSchema = z.object({ deleted: z.array(z.string()) });
const StateFileSchema = z.object({
  conversations: z.record(z.string(), z.unknown()),
});

function readable(ownerId: string, request: string) {
  return {
    ownerId,
    messages: [{ role: "user", content: request, timestampMs: 1 }],
    createdAtMs: 1,
    updatedAtMs: 1,
  };
}

/** A record of another version: its message names an approval this one has no name for. */
function setAside(ownerId: string) {
  return {
    ownerId,
    messages: [
      {
        role: "tool_result",
        content: "",
        toolName: "Bash",
        callId: "call-1",
        outcome: "done",
        allowedBy: "full_auto",
        timestampMs: 1,
      },
    ],
    createdAtMs: 1,
    updatedAtMs: 1,
  };
}

const STORED_STATE = JSON.stringify({
  conversations: {
    [CAMILLE_CONVERSATION]: readable(CAMILLE, "camille's request"),
    [CAMILLE_SET_ASIDE]: setAside(CAMILLE),
    [DANA_CONVERSATION]: readable(DANA, "dana's request"),
    [DANA_SET_ASIDE]: setAside(DANA),
  },
});

let harness: WsHarness | undefined;

async function start(): Promise<WsHarness> {
  CLAUDE_FIXTURE.use("plain");
  harness = await startWsHarness({
    provider: CLAUDE_FIXTURE.name,
    storedState: STORED_STATE,
  });
  return harness;
}

/** Writes a Codex transcript in the conversation's own Codex home, as a turn leaves one. */
async function seedCodexHome(
  running: WsHarness,
  conversationId: string,
): Promise<string> {
  const home = codexHomeFor(
    join(running.tmpDir, PROVIDER_STATE_DIR),
    conversationId,
  );
  await mkdir(home, { recursive: true });
  await writeFile(join(home, CODEX_TRANSCRIPT), conversationId);
  return home;
}

/** The state file once written: its text, and the ids of the conversations it holds. */
async function stateFile(
  running: WsHarness,
): Promise<{ raw: string; ids: string[] }> {
  await running.conversationStore.flush();
  const raw = await readFile(join(running.tmpDir, STATE_FILE), "utf8");
  const ids = Object.keys(StateFileSchema.parse(JSON.parse(raw)).conversations);
  return { raw, ids: ids.sort() };
}

describe("DELETE /conversations?owner=", () => {
  afterEach(async () => {
    await harness?.close();
    harness = undefined;
  });

  it("deletes every conversation the person owns, set-aside ones and Codex homes included, and keeps the others' (fails a route that leaves a record, a set-aside record or a Codex home of the person)", async () => {
    const running = await start();
    const camilleHome = await seedCodexHome(running, CAMILLE_CONVERSATION);
    const danaHome = await seedCodexHome(running, DANA_CONVERSATION);

    const response = await callApi(
      running.port,
      `/conversations?owner=${CAMILLE}`,
      { method: "DELETE" },
    );

    expect(response.status).toBe(200);
    expect(ErasedSchema.parse(await response.json()).deleted.sort()).toEqual([
      CAMILLE_CONVERSATION,
      CAMILLE_SET_ASIDE,
    ]);
    const stored = await stateFile(running);
    expect(stored.ids).toEqual([DANA_CONVERSATION, DANA_SET_ASIDE]);
    expect(stored.raw).not.toContain(CAMILLE);
    expect(existsSync(camilleHome)).toBe(false);
    expect(existsSync(danaHome)).toBe(true);
    expect(running.conversationStore.closure(CAMILLE_CONVERSATION)).toBe(
      "deleted",
    );
    expect(running.conversationStore.closure(CAMILLE_SET_ASIDE)).toBe(
      "deleted",
    );
  });

  it("refuses a request that names no owner and deletes nothing (fails a route that reads a missing owner as everyone)", async () => {
    const running = await start();

    const response = await callApi(running.port, "/conversations", {
      method: "DELETE",
    });

    expect(response.status).toBe(400);
    expect((await stateFile(running)).ids).toEqual([
      CAMILLE_CONVERSATION,
      CAMILLE_SET_ASIDE,
      DANA_CONVERSATION,
      DANA_SET_ASIDE,
    ]);
  });
});
