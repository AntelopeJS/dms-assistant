import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { JsonRpcClient } from "../../src/providers/json-rpc.js";
import {
  type CodexModelOption,
  listCodexModels,
  resolveCodexEffort,
} from "../../src/providers/codex/model-catalog.js";
import type { JsonValue } from "../../src/providers/codex/protocol/serde_json.generated.js";

const MAX_PAGES_CEILING = 50;

function effort(name: string) {
  return { reasoningEffort: name, description: `${name} effort` };
}

function wireModel(id: string, overrides: Record<string, JsonValue> = {}) {
  return {
    id,
    model: id,
    displayName: `Model ${id}`,
    description: `The ${id} model`,
    hidden: false,
    supportedReasoningEfforts: [effort("low"), effort("high")],
    defaultReasoningEffort: "low",
    isDefault: false,
    upgrade: null,
    ...overrides,
  };
}

const CursorParams = z.object({ cursor: z.string().nullable() });

/** A client answering `model/list` with the given pages, in order, and recording each request's cursor. */
function clientOf(pages: readonly JsonValue[]) {
  const cursors: (string | null)[] = [];
  const requestDecoded: JsonRpcClient["requestDecoded"] = vi.fn(
    (schema, method, params) => {
      expect(method).toBe("model/list");
      cursors.push(CursorParams.parse(params).cursor);
      const page = pages[cursors.length - 1] ?? pages[pages.length - 1];
      return Promise.resolve(schema.parse(page));
    },
  );
  return { client: { requestDecoded }, cursors };
}

const ALPHA: CodexModelOption = {
  id: "alpha",
  displayName: "Model alpha",
  description: "The alpha model",
  efforts: [
    { effort: "low", description: "low effort" },
    { effort: "high", description: "high effort" },
  ],
  defaultEffort: "low",
  isDefault: true,
};

describe("listCodexModels", () => {
  it("keeps what the picker shows: name, description, the efforts a model accepts with their descriptions, its default effort and whether it is the default (fails a parser that drops the efforts or the default flag)", async () => {
    const { client } = clientOf([
      { data: [wireModel("alpha", { isDefault: true })], nextCursor: null },
    ]);
    expect(await listCodexModels(client)).toEqual([ALPHA]);
  });

  it("drops a hidden model (fails a reader that lists every model the catalog holds)", async () => {
    const { client } = clientOf([
      {
        data: [wireModel("alpha"), wireModel("beta", { hidden: true })],
        nextCursor: null,
      },
    ]);
    const listed = await listCodexModels(client);
    expect(listed.map((model) => model.id)).toEqual(["alpha"]);
  });

  it("follows the cursor to the last page, in order (fails a reader that stops at the first page)", async () => {
    const { client, cursors } = clientOf([
      { data: [wireModel("alpha")], nextCursor: "page-2" },
      { data: [wireModel("beta")], nextCursor: "page-3" },
      { data: [wireModel("gamma")], nextCursor: null },
    ]);
    const listed = await listCodexModels(client);
    expect(listed.map((model) => model.id)).toEqual(["alpha", "beta", "gamma"]);
    expect(cursors).toEqual([null, "page-2", "page-3"]);
  });

  it("stops after a bounded number of pages when the cursor never ends (fails a reader that loops on a server that never answers the last page)", async () => {
    const { client, cursors } = clientOf([
      { data: [wireModel("alpha")], nextCursor: "again" },
    ]);
    await listCodexModels(client);
    expect(cursors.length).toBeGreaterThan(1);
    expect(cursors.length).toBeLessThanOrEqual(MAX_PAGES_CEILING);
  });

  it("refuses an answer whose model has no name to choose it by, rather than offering one that cannot be chosen (fails a parser that trusts the wire)", async () => {
    const { client } = clientOf([
      { data: [wireModel("alpha", { model: null })], nextCursor: null },
    ]);
    await expect(listCodexModels(client)).rejects.toThrow();
  });

  it("refuses an answer whose effort is a bare name instead of an object (fails a guard that checks the list but not its entries)", async () => {
    const { client } = clientOf([
      {
        data: [wireModel("alpha", { supportedReasoningEfforts: ["low"] })],
        nextCursor: null,
      },
    ]);
    await expect(listCodexModels(client)).rejects.toThrow();
  });
});

describe("resolveCodexEffort", () => {
  it.each([
    ["the chosen effort when the model accepts it", "high", "high"],
    [
      "the model's default when the chosen effort is not one it accepts",
      "max",
      "low",
    ],
    ["the model's default when none is chosen", null, "low"],
  ] as const)("answers %s", (_name, chosen, expected) => {
    expect(resolveCodexEffort(ALPHA, chosen)).toBe(expected);
  });

  it("answers null for a model the catalog does not list, so Codex picks its own (fails a resolver that sends an effort the unknown model may reject)", () => {
    expect(resolveCodexEffort(undefined, "high")).toBeNull();
    expect(resolveCodexEffort(undefined, null)).toBeNull();
  });
});
