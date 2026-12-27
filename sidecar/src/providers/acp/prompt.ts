import fs from "node:fs/promises";
import {
  attachedFileNote,
  joinTextSections,
  uploadsDirFor,
  writeDiskAttachment,
} from "../../agent/attachment-files.js";
import { INLINE_IMAGE_MEDIA_TYPES } from "../../constants/attachments.js";
import type { AttachmentType } from "../../protocol/messages.js";

/** A block of the prompt `session/prompt` takes: text, or an image the agent perceives. */
export type PromptBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export interface PromptContext {
  hostProjectRoot: string;
  conversationId: string;
  /** Whether the agent declared it takes image blocks. */
  acceptsImages: boolean;
}

function isPerceivableImage(mimeType: string): boolean {
  return INLINE_IMAGE_MEDIA_TYPES.some((type) => type === mimeType);
}

/**
 * The prompt of one turn. The project prompt leads, when it is to be said
 * again, as a text block of its own. An image goes as an image block when the
 * agent takes them; every other attachment lands on disk and is named by its
 * path in the text, as on the Codex path.
 */
export async function buildPromptBlocks(
  systemPrompt: string | undefined,
  text: string,
  attachments: readonly AttachmentType[],
  context: PromptContext,
): Promise<PromptBlock[]> {
  const images = attachments.filter(
    (attachment) =>
      context.acceptsImages && isPerceivableImage(attachment.mimeType),
  );
  const others = attachments.filter(
    (attachment) => !images.includes(attachment),
  );
  const notes: string[] = [];
  if (others.length > 0) {
    const dir = uploadsDirFor(context.hostProjectRoot, context.conversationId);
    await fs.mkdir(dir, { recursive: true });
    for (const [index, attachment] of others.entries()) {
      notes.push(
        attachedFileNote(await writeDiskAttachment(attachment, index, dir)),
      );
    }
  }
  const lead: PromptBlock[] =
    systemPrompt === undefined ? [] : [{ type: "text", text: systemPrompt }];
  return [
    ...lead,
    ...images.map((image): PromptBlock => ({
      type: "image",
      data: image.data,
      mimeType: image.mimeType,
    })),
    { type: "text", text: joinTextSections(text, notes) },
  ];
}
