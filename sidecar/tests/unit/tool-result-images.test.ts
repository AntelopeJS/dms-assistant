import { describe, expect, it } from "vitest";
import { createHeldCalls } from "../../src/agent/held-calls.js";
import type { RunnerToolResult } from "../../src/agent/runner-events.js";
import { endToolCall } from "../../src/server/tool-calls.js";
import type { StoredMessage } from "../../src/state/types.js";

const IMAGE_BYTES = 40;
const IMAGE_DATA = Buffer.alloc(IMAGE_BYTES, 7).toString("base64");
const TEXT_BLOCK = { type: "text", text: '{"ok":true}' };
const KEPT_IMAGE = { type: "image", mimeType: "image/png", bytes: IMAGE_BYTES };

/** What ending a call with `result` stores in the transcript and sends the chat. */
function endWith(result: RunnerToolResult["result"]) {
  const stored: StoredMessage[] = [];
  const event = endToolCall(
    {
      turns: { get: () => undefined },
      conversationStore: {
        get: () => null,
        appendMessage: (_id, message) => {
          stored.push(message);
        },
        patchMessages: () => {},
      },
      callAudit: { lookup: () => undefined },
      heldCalls: createHeldCalls(),
    },
    "conv-images",
    { type: "tool_result", callId: "c1", result, isError: false },
  );
  return { stored: stored[0]?.content, sent: event.result };
}

describe("the result an ended call keeps", () => {
  it.each([
    {
      provider: "Claude's blocks",
      result: [
        TEXT_BLOCK,
        {
          type: "image",
          source: { type: "base64", media_type: "image/png", data: IMAGE_DATA },
        },
      ],
      kept: [TEXT_BLOCK, KEPT_IMAGE],
    },
    {
      provider: "Codex's MCP result",
      result: {
        isError: false,
        content: [
          TEXT_BLOCK,
          { type: "image", data: IMAGE_DATA, mimeType: "image/png" },
        ],
        structuredContent: { ok: true },
      },
      kept: {
        isError: false,
        content: [TEXT_BLOCK, KEPT_IMAGE],
        structuredContent: { ok: true },
      },
    },
  ])(
    "holds an image's type and size, not its bytes, in $provider (fails handling the other shape alone, or changing the provider's own result)",
    ({ result, kept }) => {
      const original = structuredClone(result);
      const { stored, sent } = endWith(result);
      expect(stored).toBe(JSON.stringify(kept));
      expect(sent).toEqual(kept);
      expect(result).toEqual(original);
    },
  );

  it.each([
    { what: "a tool's own data field", result: { data: IMAGE_DATA } },
    {
      what: "blocks and fields that hold data but no image",
      result: {
        total: 1,
        content: [{ type: "row", data: IMAGE_DATA, mimeType: "image/png" }],
        data: IMAGE_DATA,
      },
    },
    {
      what: "an image given by its URL",
      result: [
        { type: "image", source: { type: "url", url: "https://a.test/b.png" } },
      ],
    },
    { what: "text", result: IMAGE_DATA },
  ])(
    "leaves $what as it is (fails dropping every `data`, or every image block)",
    ({ result }) => {
      const { stored, sent } = endWith(result);
      expect(stored).toBe(JSON.stringify(result));
      expect(sent).toEqual(result);
    },
  );
});
