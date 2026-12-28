import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  callApi,
  requireValue,
  startWsHarness,
  type WsHarness,
} from "../helpers/ws-harness.js";

const CONVERSATION_ID = "two-files";
const CALL_ID = "edit-data";
const TEST_TIMEOUT_MS = 30_000;

const DETAIL = z.looseObject({
  diff: z.array(z.looseObject({ path: z.string() })),
});

describe("the detail of an activity row", () => {
  let harness: WsHarness | undefined;

  afterEach(async () => {
    await harness?.close();
    harness = undefined;
  });

  it(
    "shows the diff of the file it edited alone (fails a match on the end of the path, which adds a.ts to src/data.ts)",
    async () => {
      harness = await startWsHarness({ provider: "claude", withProject: true });
      const { conversationStore, projectRoot } = harness;
      const { checkpoints } = requireValue(harness.bridge.services);
      const turn = checkpoints.beginTurn(CONVERSATION_ID);
      await turn.ready();
      await mkdir(join(projectRoot, "src"));
      await writeFile(join(projectRoot, "a.ts"), "export const a = 1;\n");
      await writeFile(
        join(projectRoot, "src/data.ts"),
        "export const b = 2;\n",
      );
      const changeSet = await turn.finish({
        conversationId: CONVERSATION_ID,
        title: "Two files",
        agent: "claude",
        scope: "vibe",
        isAutoFix: false,
        approvalsNeeded: 0,
        builderOps: 0,
        typecheck: "skipped",
      });
      const changeSetId = changeSet?.id;
      conversationStore.appendMessage(CONVERSATION_ID, {
        role: "tool_use",
        toolName: "Write",
        callId: CALL_ID,
        content: JSON.stringify({
          file_path: join(projectRoot, "src/data.ts"),
          content: "export const b = 2;\n",
        }),
        timestampMs: Date.now(),
        changeSetId,
      });
      const response = await callApi(
        harness.port,
        `/activity/${encodeURIComponent(`${CONVERSATION_ID}:${CALL_ID}`)}`,
      );
      const { diff } = DETAIL.parse(await response.json());
      expect(changeSet?.files.map((file) => file.path)).toEqual([
        "a.ts",
        "src/data.ts",
      ]);
      expect(diff.map((file) => file.path)).toEqual(["src/data.ts"]);
    },
    TEST_TIMEOUT_MS,
  );
});
