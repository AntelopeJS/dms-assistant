import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  createCollector,
  developmentOwner,
  openChat,
  sendWire,
  startWsHarness,
  type WsHarness,
} from "../helpers/ws-harness.js";

const WAIT_TIMEOUT_MS = 5_000;
const CAMILLE = developmentOwner("u-camille", "Camille");
const CHANGE_SETS_FILE =
  "project/node_modules/.cache/dms-assistant/change-sets.json";

let harness: WsHarness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

function changeSet(
  number: number,
  conversationId: string,
  state: "applied" | "undone",
  paths: string[],
) {
  return {
    id: `set-${number}`,
    number,
    conversationId,
    title: "Edit",
    createdAtMs: Date.now(),
    agent: "claude",
    scope: "vibe",
    isAutoFix: false,
    overlapped: false,
    files: paths.map((path) => ({
      path,
      status: "modified",
      added: 1,
      removed: 0,
    })),
    added: 1,
    removed: 0,
    typecheck: "passed",
    state,
    approvalsNeeded: 0,
    builderOps: 0,
    beforeTree: "0",
    afterTree: "0",
  };
}

it("counts each conversation's own files, and as undone only those no applied set still changes (fails a list that gives a conversation another one's change sets, or keeps only its last)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dms-assistant-counts-"));
  const file = join(dir, CHANGE_SETS_FILE);
  await mkdir(dirname(file), { recursive: true });
  const changeSets = [
    changeSet(1, "conv-both", "applied", ["a.ts", "b.ts"]),
    changeSet(2, "conv-undone", "undone", ["a.ts"]),
    changeSet(3, "conv-both", "undone", ["b.ts", "c.ts"]),
    changeSet(4, "conv-both", "applied", ["d.ts"]),
  ];
  await writeFile(file, JSON.stringify({ nextNumber: 5, changeSets }));
  harness = await startWsHarness({
    provider: "claude",
    withProject: true,
    resumeDir: dir,
  });
  for (const id of ["conv-both", "conv-undone", "conv-none"]) {
    harness.conversationStore.claim(id, CAMILLE.userId);
  }
  const socket = await openChat(harness.port);
  const events = createCollector(socket, WAIT_TIMEOUT_MS);
  sendWire(socket, { type: "actor", ...CAMILLE });
  sendWire(socket, { type: "list_conversations" });
  const list = await events.next((e) => e.type === "conversation_list");
  expect(list.conversations).toHaveLength(3);
  expect(list.conversations).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: "conv-both",
        filesChanged: 3,
        filesUndone: 1,
      }),
      expect.objectContaining({
        id: "conv-undone",
        filesChanged: 0,
        filesUndone: 1,
      }),
      expect.objectContaining({
        id: "conv-none",
        filesChanged: 0,
        filesUndone: 0,
      }),
    ]),
  );
  socket.close();
});
