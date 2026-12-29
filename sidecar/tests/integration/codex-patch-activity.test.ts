import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type WebSocket from "ws";
import { z } from "zod";
import type { ToolArgs } from "../../src/agent/edit-targets.js";
import { PERMISSION_DECISIONS } from "../../src/constants/permissions.js";
import { CODEX_FIXTURE } from "../helpers/provider-fixtures.js";
import {
  answerPermission,
  callApi,
  createCollector,
  openChat,
  requireValue,
  sendHello,
  sendUserMessage,
  startWsHarness,
  type WsHarness,
} from "../helpers/ws-harness.js";

const CONVERSATION_ID = "conv-patch";
const PATCH_ID = "call_patch";
const WAIT_TIMEOUT_MS = 10_000;
const TEST_TIMEOUT_MS = 30_000;

const PageSchema = z.object({
  results: z.array(
    z.looseObject({
      id: z.string(),
      target: z.string(),
      result: z.string(),
      category: z.array(z.string()),
    }),
  ),
});

const DetailSchema = z.looseObject({
  changeSetNumber: z.number(),
  diff: z.array(
    z.looseObject({
      path: z.string(),
      hunks: z.array(
        z.looseObject({
          lines: z.array(z.looseObject({ kind: z.string(), text: z.string() })),
        }),
      ),
    }),
  ),
});

/** One Codex turn that asks to add `a.ts` and to update `b.ts` in one patch. */
function patchTurn(projectRoot: string): string {
  const item = {
    type: "fileChange",
    id: PATCH_ID,
    changes: [
      {
        path: join(projectRoot, "a.ts"),
        kind: { type: "add" },
        diff: "export const a = 1;\n",
      },
      {
        path: join(projectRoot, "b.ts"),
        kind: { type: "update" },
        diff: "@@ -1 +1 @@\n-export const b = 1;\n+export const b = 2;\n",
      },
    ],
  };
  const received = (method: string, params: ToolArgs, id?: number) => ({
    dir: "in",
    msg: { id, method, params: { threadId: "mock-thread", ...params } },
  });
  return [
    { dir: "out", msg: { id: 3, method: "turn/start", params: {} } },
    received("turn/started", { turn: { id: "t", status: "inProgress" } }),
    received("item/started", { item: { ...item, status: "inProgress" } }),
    received("item/fileChange/requestApproval", { itemId: PATCH_ID }, 0),
    received("item/completed", { item: { ...item, status: "completed" } }),
    received("turn/completed", { turn: { id: "t", status: "completed" } }),
  ]
    .map((frame) => JSON.stringify(frame))
    .join("\n");
}

describe("the Activity rows of a Codex patch the person approved", () => {
  let harness: WsHarness | undefined;
  let client: WebSocket | undefined;

  afterEach(async () => {
    client?.close();
    await harness?.close();
    harness = undefined;
    CODEX_FIXTURE.reset();
  });

  async function rows() {
    const response = await callApi(harness?.port ?? 0, "/activity");
    const { results } = PageSchema.parse(await response.json());
    return results.sort((a, b) => a.target.localeCompare(b.target));
  }

  it(
    "are one per file, marked as asked, with the diff the person approved (fails a feed that lists the approval beside its files, or shows what the whole turn wrote)",
    async () => {
      CODEX_FIXTURE.use("permission");
      harness = await startWsHarness({ provider: "codex", withProject: true });
      const { projectRoot, tmpDir, port } = harness;
      await writeFile(join(projectRoot, "b.ts"), "export const b = 1;\n");
      const script = join(tmpDir, "patch.jsonl");
      await writeFile(script, patchTurn(projectRoot));
      process.env.MOCK_CODEX_SCRIPT = script;
      client = await openChat(port);
      const frames = createCollector(client, WAIT_TIMEOUT_MS);
      sendHello(client, CONVERSATION_ID);
      sendUserMessage(client, CONVERSATION_ID, "go");

      const request = await frames.next((e) => e.type === "permission_request");
      expect(
        (await rows()).map((row) => [row.target, row.result, row.category]),
      ).toEqual([
        ["a.ts", "pending", ["asked"]],
        ["b.ts", "pending", ["asked"]],
      ]);

      const { turns } = requireValue(harness.bridge.services);
      await turns.get(CONVERSATION_ID)?.checkpoint.ready();
      await writeFile(join(projectRoot, "a.ts"), "export const a = 1;\n");
      await writeFile(
        join(projectRoot, "b.ts"),
        "export const b = 2;\nexport const later = 3;\n",
      );
      answerPermission(client, request, PERMISSION_DECISIONS.ALLOW_ONCE);
      await frames.next((e) => e.type === "change_set");

      const settled = await rows();
      expect(
        settled.map((row) => [row.target, row.result, row.category]),
      ).toEqual([
        ["a.ts", "done", ["changed", "asked"]],
        ["b.ts", "done", ["changed", "asked"]],
      ]);
      const detail = await callApi(
        port,
        `/activity/${encodeURIComponent(settled[1]?.id ?? "")}`,
      );
      const { changeSetNumber, diff } = DetailSchema.parse(await detail.json());
      expect(changeSetNumber).toBe(1);
      expect(
        diff.map((file) => [
          file.path,
          file.hunks.flatMap((hunk) =>
            hunk.lines.map((line) => [line.kind, line.text]),
          ),
        ]),
      ).toEqual([
        [
          "b.ts",
          [
            ["remove", "export const b = 1;"],
            ["add", "export const b = 2;"],
          ],
        ],
      ]);
    },
    TEST_TIMEOUT_MS,
  );
});
