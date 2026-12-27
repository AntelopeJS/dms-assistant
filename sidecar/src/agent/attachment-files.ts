import fs from "node:fs/promises";
import path from "node:path";
import {
  MAX_INLINE_TEXT_CHARS,
  MAX_UPLOAD_NAME_LENGTH,
  UPLOADS_DIR_SEGMENT,
} from "../constants/attachments.js";
import { STATE_DIR_SEGMENTS } from "../constants/paths.js";
import type { AttachmentType } from "../protocol/messages.js";
import { safeDirSegment } from "../state/safe-segment.js";

const FALLBACK_FILE_NAME = "file";

/**
 * Reduce an arbitrary upload name to a safe basename (strip directory parts and
 * characters that could escape or confuse the uploads dir), whose end, the
 * extension included, is kept when it is too long. Empty → "file".
 */
function sanitizeFileName(name: string): string {
  const base = path
    .basename(name)
    .replace(/[^\w.\- ]+/g, "_")
    .trim()
    .slice(-MAX_UPLOAD_NAME_LENGTH);
  return base.length > 0 ? base : FALLBACK_FILE_NAME;
}

export function uploadsDirFor(
  hostProjectRoot: string,
  conversationId: string,
): string {
  return path.join(
    hostProjectRoot,
    ...STATE_DIR_SEGMENTS,
    UPLOADS_DIR_SEGMENT,
    safeDirSegment(conversationId),
  );
}

/**
 * Write one attachment to the uploads dir and return its absolute path. The
 * index disambiguates files that share a name within one message.
 */
export async function writeDiskAttachment(
  att: AttachmentType,
  index: number,
  dir: string,
): Promise<string> {
  const fileName = `${Date.now()}-${index}-${sanitizeFileName(att.name)}`;
  const filePath = path.join(dir, fileName);
  await fs.writeFile(filePath, Buffer.from(att.data, "base64"));
  return filePath;
}

export function attachedFileNote(filePath: string): string {
  return `[Attached file: ${filePath}]`;
}

/** A file's text, or undefined when its bytes are no UTF-8 text. */
function textOf(att: AttachmentType): string | undefined {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.from(att.data, "base64"),
    );
    return text.includes("\0") ? undefined : text;
  } catch {
    return undefined;
  }
}

/**
 * What an agent that cannot open files is given of one: its text, cut when it
 * is too long, or that it cannot be read.
 */
export function attachedContentNote(att: AttachmentType): string {
  const text = textOf(att);
  if (text === undefined) {
    return `[Attached file: ${att.name}. You cannot read this kind of file: say so, and ask for text, a PDF or an image instead.]`;
  }
  const cut =
    text.length > MAX_INLINE_TEXT_CHARS
      ? `\n[Only the first ${MAX_INLINE_TEXT_CHARS} characters are attached.]`
      : "";
  return `${attachedFileNote(att.name)}\n${text.slice(0, MAX_INLINE_TEXT_CHARS)}${cut}\n[End of ${att.name}]`;
}

export function joinTextSections(text: string, noteLines: string[]): string {
  const notes = noteLines.join("\n");
  const sections = [text.trim(), notes].filter((s) => s.length > 0);
  return sections.join("\n\n");
}
