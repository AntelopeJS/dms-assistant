/**
 * Max size of a single attachment, measured on the raw (pre-base64) bytes.
 */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;

/**
 * Image media types Claude can perceive natively — inlined as `image` blocks.
 * Anything else image-like (e.g. svg, bmp) falls through to the on-disk path.
 */
const INLINE_IMAGE_MEDIA_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
] as const;

export type InlineImageMediaType = (typeof INLINE_IMAGE_MEDIA_TYPES)[number];

export function isInlineImage(
  mimeType: string,
): mimeType is InlineImageMediaType {
  return INLINE_IMAGE_MEDIA_TYPES.some((type) => type === mimeType);
}

/**
 * PDFs are inlined as `document` blocks (native perception).
 */
export const PDF_MEDIA_TYPE = "application/pdf";

/**
 * Sub-directory (under the dms-assistant state dir) where non-inline attachments are
 * written so the agent can read them by path.
 */
export const UPLOADS_DIR_SEGMENT = "uploads";

/** Characters of an attached text an agent without file tools is given. */
export const MAX_INLINE_TEXT_CHARS = 200_000;

/** Longest stored file name, in bytes: file systems take 255, prefix included. */
export const MAX_UPLOAD_NAME_LENGTH = 200;

/**
 * Cap on a single WS frame. A full message carries every attachment base64-
 * encoded (~1.34x the raw bytes), so the worst case is roughly
 * MAX_ATTACHMENTS_PER_MESSAGE * MAX_ATTACHMENT_BYTES * 1.34; size the frame
 * generously above that (ws defaults to 100 MiB, which would drop such frames).
 */
export const WS_MAX_PAYLOAD_BYTES = 384 * 1024 * 1024;

/** Bytes of queued messages held for every user together. */
export const MAX_QUEUED_BYTES = 2 * WS_MAX_PAYLOAD_BYTES;

/** The half of those bytes one user may hold: one message of the largest size. */
export const MAX_USER_QUEUED_BYTES = MAX_QUEUED_BYTES / 2;
