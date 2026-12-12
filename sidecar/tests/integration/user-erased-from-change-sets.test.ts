import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { PERMISSION_DECISIONS } from "../../src/constants/permissions.js";
import {
  answerPermission,
  callApi,
  createCollector,
  developmentOwner,
  openChat,
  requireValue,
  sendHello,
  sendUserMessage,
  sendWire,
  startWsHarness,
  type WsHarness,
} from "../helpers/ws-harness.js";

const SCRIPTS = resolve(import.meta.dirname, "../fixtures/mock-claude/scripts");
const CONVERSATION_ID = "conv-erased";
const EDITED_FILE = "src/pages/home.vue";
const WAIT_TIMEOUT_MS = 15_000;
const TEST_TIMEOUT_MS = 30_000;
const ERASE_PATH = "/changes/erase-actor";
const CHANGE_SETS_FILE = join(
  "project",
  "node_modules",
  ".cache",
  "dms-assistant",
  "change-sets.json",
);

const CAMILLE = {
  userId: "u-camille",
  name: "Camille",
  email: "camille@acme.test",
};
const DANA = { userId: "u-dana", name: "Dana" };

const LEGACY_SET = "set-legacy";
const DANA_SET = "set-dana";
const SET_ASIDE = "set-aside";

const StoredFileSchema = z.object({
  changeSets: z.array(
    z.looseObject({
      id: z.string(),
      stateLog: z.array(z.looseObject({ state: z.string() })).optional(),
    }),
  ),
});
const ErasedSchema = z.object({ erased: z.array(z.string()) });

interface StoredChange {
  state: "applied" | "undone";
  atMs: number;
  by?: string;
  byId?: string;
}

/** The fields a stored change set names people in. */
interface StoredActors {
  askedBy?: string;
  askedById?: string;
  stateChangedBy?: string;
  stateChangedById?: string;
  stateLog?: StoredChange[];
}

interface EraseRequest {
  userId?: string;
  email?: string;
}

/** A change set as a turn of an earlier session left it, with the people `actors` names. */
function storedSet(id: string, number: number, actors: StoredActors) {
  const atMs = Date.now();
  return {
    id,
    number,
    conversationId: `conv-${id}`,
    title: id,
    createdAtMs: atMs,
    agent: "claude",
    scope: "vibe",
    isAutoFix: false,
    overlapped: false,
    files: [
      { path: `src/${id}.vue`, status: "modified", added: 1, removed: 0 },
    ],
    added: 1,
    removed: 0,
    typecheck: "passed",
    state: "undone",
    stateChangedAtMs: atMs,
    approvalsNeeded: 0,
    builderOps: 0,
    beforeTree: "0",
    afterTree: "0",
    ...actors,
  };
}

/**
 * Camille's email on a set written before change sets kept ids (her account
 * had no name), Dana's set, and a set of a later version this one sets aside.
 */
function storedChangeSets(): string {
  const atMs = Date.now();
  return JSON.stringify({
    nextNumber: 4,
    changeSets: [
      storedSet(LEGACY_SET, 1, {
        askedBy: CAMILLE.email,
        stateChangedBy: CAMILLE.email,
        stateLog: [{ state: "undone", atMs, by: CAMILLE.email }],
      }),
      storedSet(DANA_SET, 2, {
        askedBy: DANA.name,
        askedById: DANA.userId,
        stateChangedBy: DANA.name,
        stateChangedById: DANA.userId,
        stateLog: [{ state: "undone", atMs, by: DANA.name, byId: DANA.userId }],
      }),
      {
        ...storedSet(SET_ASIDE, 3, {
          askedBy: CAMILLE.name,
          askedById: CAMILLE.userId,
          stateLog: [
            { state: "undone", atMs, by: CAMILLE.name, byId: CAMILLE.userId },
          ],
        }),
        agent: "agent-of-a-later-version",
      },
    ],
  });
}

let harness: WsHarness | undefined;

/** A project whose change sets file holds `contents` when the sidecar starts. */
async function startOver(contents: string): Promise<WsHarness> {
  const dir = await mkdtemp(join(tmpdir(), "dms-assistant-erase-"));
  const file = join(dir, CHANGE_SETS_FILE);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, contents);
  process.env.MOCK_CLAUDE = "1";
  process.env.MOCK_CLAUDE_SCRIPT = join(SCRIPTS, "edit-file.json");
  harness = await startWsHarness({
    provider: "claude",
    withProject: true,
    settings: { generationMode: "vibe" },
    resumeDir: dir,
  });
  return harness;
}

async function readStored(running: WsHarness) {
  const raw = await readFile(join(running.tmpDir, CHANGE_SETS_FILE), "utf8");
  return { raw, stored: StoredFileSchema.parse(JSON.parse(raw)) };
}

/** Camille asks for an edit, undoes it on the Changes page, then redoes it in the chat. */
async function camilleChangesAndUndoes(running: WsHarness): Promise<string> {
  const client = await openChat(running.port);
  const collector = createCollector(client, WAIT_TIMEOUT_MS);
  sendWire(client, {
    type: "actor",
    ...developmentOwner(CAMILLE.userId, CAMILLE.name),
  });
  sendHello(client, CONVERSATION_ID);
  const file = join(running.projectRoot, EDITED_FILE);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, "<p>Hello</p>\n");
  sendUserMessage(client, CONVERSATION_ID, "Say hello to the world");
  const prompt = await collector.next((e) => e.type === "permission_request");
  await writeFile(file, "<p>Hello world</p>\n");
  answerPermission(client, prompt, PERMISSION_DECISIONS.ALLOW_ONCE);
  const recorded = await collector.next((e) => e.type === "change_set");
  const changeSetId = requireValue(requireValue(recorded.changeSet).id);
  const undone = await callApi(running.port, `/changes/${changeSetId}/undo`, {
    method: "POST",
    body: JSON.stringify({
      actor: { userId: CAMILLE.userId, name: CAMILLE.name },
    }),
  });
  expect(undone.status).toBe(200);
  sendWire(client, {
    type: "change_set_action",
    conversationId: CONVERSATION_ID,
    changeSetId,
    action: "redo",
  });
  await collector.next(
    (e) => e.type === "change_set" && e.changeSet?.state === "applied",
  );
  client.close();
  return changeSetId;
}

function eraseActor(running: WsHarness, body: EraseRequest): Promise<Response> {
  return callApi(running.port, ERASE_PATH, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

afterEach(async () => {
  await harness?.close();
  harness = undefined;
  delete process.env.MOCK_CLAUDE;
  delete process.env.MOCK_CLAUDE_SCRIPT;
});

describe("erasing a deleted user from the change sets", () => {
  it(
    "leaves no name, email or id of the user in change-sets.json, set-aside sets included, and keeps the others' (fails a sidecar that records only names, or erases only the sets it can read)",
    async () => {
      const running = await startOver(storedChangeSets());
      const turnSet = await camilleChangesAndUndoes(running);
      const before = await vi.waitFor(async () => {
        const read = await readStored(running);
        const recorded = read.stored.changeSets.find((s) => s.id === turnSet);
        expect(recorded?.stateLog).toHaveLength(2);
        return read;
      });
      expect(before.raw).toContain(`"askedBy": "${CAMILLE.name}"`);
      expect(before.raw).toContain(`"by": "${CAMILLE.name}"`);

      const response = await eraseActor(running, {
        userId: CAMILLE.userId,
        email: CAMILLE.email,
      });

      expect(response.status).toBe(200);
      const { erased } = ErasedSchema.parse(await response.json());
      expect([...erased].sort()).toEqual([turnSet, LEGACY_SET].sort());
      const after = await readStored(running);
      expect(after.raw).not.toContain(CAMILLE.name);
      expect(after.raw).not.toContain(CAMILLE.userId);
      expect(after.raw).not.toContain(CAMILLE.email);
      const byId = new Map(after.stored.changeSets.map((set) => [set.id, set]));
      expect(byId.get(DANA_SET)).toMatchObject({
        askedBy: DANA.name,
        askedById: DANA.userId,
        stateChangedBy: DANA.name,
        stateChangedById: DANA.userId,
        stateLog: [{ state: "undone", by: DANA.name, byId: DANA.userId }],
      });
      expect(
        byId.get(turnSet)?.stateLog?.map((change) => change.state),
      ).toEqual(["undone", "applied"]);
      expect(byId.get(SET_ASIDE)).toMatchObject({
        agent: "agent-of-a-later-version",
        stateLog: [{ state: "undone" }],
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "refuses a request that names no user and erases nothing (fails a route that matches every set recorded without an id)",
    async () => {
      const running = await startOver(storedChangeSets());
      const before = await readStored(running);

      const response = await eraseActor(running, { email: CAMILLE.email });

      expect(response.status).toBe(400);
      expect((await readStored(running)).raw).toBe(before.raw);
    },
    TEST_TIMEOUT_MS,
  );
});
