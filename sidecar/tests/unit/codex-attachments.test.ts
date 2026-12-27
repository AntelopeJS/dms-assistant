import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttachmentType } from "../../src/protocol/messages.js";
import { MAX_INLINE_TEXT_CHARS } from "../../src/constants/attachments.js";
import { buildTurnContent } from "../../src/providers/claude/attachments.js";
import { buildCodexTurnInput } from "../../src/providers/codex/attachments.js";

const TMP_PREFIX = "dms-assistant-attach-";
const CONVERSATION = "conv-attach";

/** Smallest valid one-page PDF: enough for a rasterizer to produce a page. */
const MINIMAL_PDF = [
  "%PDF-1.4",
  "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj",
  "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj",
  "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj",
  "trailer<</Root 1 0 R>>",
  "%%EOF",
].join("\n");

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function firstText(
  input: Awaited<ReturnType<typeof buildCodexTurnInput>>,
): string {
  const [first] = input;
  return first?.type === "text" ? first.text : "";
}

function attachment(
  name: string,
  mimeType: string,
  data: string,
): AttachmentType {
  return { name, mimeType, size: Buffer.from(data, "base64").length, data };
}

describe("codex turn input", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), TMP_PREFIX));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("passes plain text straight through when nothing is attached", async () => {
    const input = await buildCodexTurnInput("hello", [], {
      hostProjectRoot: root,
      conversationId: CONVERSATION,
      canOpenFiles: true,
    });
    expect(input).toEqual([{ type: "text", text: "hello", text_elements: [] }]);
  });

  it("hands an image over as a local image path the model can perceive", async () => {
    const input = await buildCodexTurnInput(
      "look",
      [attachment("shot.png", "image/png", PNG_BASE64)],
      {
        hostProjectRoot: root,
        conversationId: CONVERSATION,
        canOpenFiles: true,
      },
    );
    const images = input.flatMap((item) =>
      item.type === "localImage" ? [item] : [],
    );
    expect(images).toHaveLength(1);
    const written = await readFile(images[0]?.path ?? "");
    expect(written.length).toBeGreaterThan(0);
  });

  it("references a non-perceivable file by absolute path in the text", async () => {
    const input = await buildCodexTurnInput(
      "read this",
      [
        attachment(
          "notes.txt",
          "text/plain",
          Buffer.from("hello").toString("base64"),
        ),
      ],
      {
        hostProjectRoot: root,
        conversationId: CONVERSATION,
        canOpenFiles: true,
      },
    );
    expect(input.filter((item) => item.type === "localImage")).toHaveLength(0);
    const text = firstText(input);
    expect(text).toContain("[Attached file:");
    expect(text).toContain("notes.txt");
  });

  it("rasterizes a PDF into pages, or falls back to referencing it", async () => {
    const pdfPath = join(root, "probe.pdf");
    await writeFile(pdfPath, MINIMAL_PDF);
    const input = await buildCodexTurnInput(
      "summarize",
      [
        attachment(
          "doc.pdf",
          "application/pdf",
          Buffer.from(MINIMAL_PDF).toString("base64"),
        ),
      ],
      {
        hostProjectRoot: root,
        conversationId: CONVERSATION,
        canOpenFiles: true,
      },
    );
    const images = input.filter((item) => item.type === "localImage");
    const text = firstText(input);
    expect(images.length > 0 || text.includes("[Attached file:")).toBe(true);
  });
});

describe("an attachment the agent cannot take whole", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), TMP_PREFIX));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  const base64 = (text: string | Uint8Array) =>
    Buffer.from(text).toString("base64");
  const analyst = () => ({
    hostProjectRoot: root,
    conversationId: CONVERSATION,
    canOpenFiles: false,
  });

  it("gives Analyst the text of a file it has no tool to open, on Codex and on Claude Code (fails a path the agent cannot follow)", async () => {
    const csv = [attachment("sales.csv", "text/csv", base64("month;total"))];
    const codex = await buildCodexTurnInput("sum it", csv, analyst());
    expect(firstText(codex)).toContain("month;total");
    expect(await buildTurnContent("sum it", csv, analyst())).toContain(
      "month;total",
    );
  });

  it("tells Analyst when a file is cut or cannot be read (fails a content passed on as if it were whole)", async () => {
    const long = await buildTurnContent(
      "read",
      [attachment("a.txt", "text/plain", base64("é".repeat(300_000)))],
      analyst(),
    );
    expect(long).toContain(
      `Only the first ${MAX_INLINE_TEXT_CHARS} characters are attached`,
    );
    expect(long.length).toBeLessThan(MAX_INLINE_TEXT_CHARS + 1000);
    const binary = await buildTurnContent(
      "read",
      [attachment("a.xlsx", "", base64(Uint8Array.of(80, 75, 3, 4, 0, 255)))],
      analyst(),
    );
    expect(binary).toContain("You cannot read this kind of file");
  });

  it("stores a file whose name is as long as a name may be (fails a prefix that pushes it past the file system's limit)", async () => {
    const name = `${"n".repeat(251)}.csv`;
    const input = await buildCodexTurnInput(
      "read",
      [attachment(name, "text/csv", base64("a;b"))],
      {
        hostProjectRoot: root,
        conversationId: CONVERSATION,
        canOpenFiles: true,
      },
    );
    const path = /\[Attached file: (.+)\]/.exec(firstText(input))?.[1] ?? "";
    expect(basename(path)).toMatch(/\.csv$/);
    expect(await readFile(path, "utf8")).toBe("a;b");
  });

  it.skipIf(process.platform === "win32")(
    "says that a PDF of more pages than it hands over may go on (fails a file cut in silence)",
    async () => {
      const bin = await mkdtemp(join(root, "bin-"));
      const command = join(bin, "pdftoppm");
      await writeFile(
        command,
        '#!/bin/sh\nfor last; do :; done\nfor i in $(seq 10 29); do echo x > "$last-$i.png"; done\n',
      );
      await chmod(command, 0o755);
      vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH ?? ""}`);
      const input = await buildCodexTurnInput(
        "summarize",
        [attachment("long.pdf", "application/pdf", base64(MINIMAL_PDF))],
        {
          hostProjectRoot: root,
          conversationId: CONVERSATION,
          canOpenFiles: true,
        },
      );
      expect(input.filter((item) => item.type === "localImage")).toHaveLength(
        20,
      );
      expect(firstText(input)).toContain(
        "long.pdf: only the first 20 pages are attached",
      );
    },
  );
});
