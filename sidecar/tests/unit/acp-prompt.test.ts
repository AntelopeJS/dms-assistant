import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildPromptBlocks } from "../../src/providers/acp/prompt.js";

const PNG = {
  name: "mock.png",
  mimeType: "image/png",
  size: 4,
  data: Buffer.from("png!").toString("base64"),
};
const PDF = {
  name: "brief.pdf",
  mimeType: "application/pdf",
  size: 4,
  data: Buffer.from("%PDF").toString("base64"),
};

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dms-assistant-acp-prompt-"));
});

afterEach(() => rm(root, { recursive: true, force: true }));

function context(acceptsImages: boolean) {
  return { hostProjectRoot: root, conversationId: "c1", acceptsImages };
}

describe("the prompt of an ACP turn", () => {
  it("is the request alone, when there is nothing to say again and nothing attached (fails a prompt that always carries a project prompt)", async () => {
    expect(
      await buildPromptBlocks(undefined, "Do it", [], context(true)),
    ).toEqual([{ type: "text", text: "Do it" }]);
  });

  it("leads with the project prompt as a block of its own, before the request (fails a prompt that glues the two into one block)", async () => {
    expect(
      await buildPromptBlocks("About the project", "Do it", [], context(true)),
    ).toEqual([
      { type: "text", text: "About the project" },
      { type: "text", text: "Do it" },
    ]);
  });

  it("hands an image to an agent that takes images, as an image block (fails a prompt that writes every image to disk)", async () => {
    const blocks = await buildPromptBlocks(
      undefined,
      "Look",
      [PNG],
      context(true),
    );
    expect(blocks).toEqual([
      { type: "image", data: PNG.data, mimeType: "image/png" },
      { type: "text", text: "Look" },
    ]);
  });

  it("writes what the agent cannot perceive to disk and names its path in the request (fails a prompt that drops an attachment the agent cannot see)", async () => {
    const blocks = await buildPromptBlocks(
      undefined,
      "Read",
      [PDF, PNG],
      context(false),
    );
    expect(blocks).toHaveLength(1);
    const [only] = blocks;
    const text = only?.type === "text" ? only.text : "";
    const paths = [...text.matchAll(/\[Attached file: (.+)\]/g)].map(
      (match) => match[1] ?? "",
    );
    expect(paths).toHaveLength(2);
    expect(await readFile(paths[0] ?? "", "utf8")).toBe("%PDF");
    expect(paths.every((path) => path.startsWith(root))).toBe(true);
  });
});
