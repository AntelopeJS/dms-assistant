import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { STATE_FILE_ENCODING, STATE_LOG_PREFIX } from "../constants/state.js";
import { QueuedItemSchema } from "../protocol/messages.js";
import { writeFileWhole } from "./atomic-file.js";

const LINE_BREAK = "\n";

const StoredFollowUpSchema = z.object({
  conversationId: z.string(),
  userId: z.string(),
  item: QueuedItemSchema,
});

/** A queued message as stored: its conversation, and whose share of the queues it counts in. */
export type StoredFollowUp = z.infer<typeof StoredFollowUpSchema>;

/** The queued messages of every conversation on disk, one JSON line each, in the order they run. */
export interface QueueFile {
  /** What the last run left; a line this version cannot read is left out. */
  read(): Promise<StoredFollowUp[]>;
  /** Replaces the file. Only the last of the lists given during a write is written after it. */
  write(followUps: readonly StoredFollowUp[]): void;
  /** Resolves once the last list given is on disk. */
  flush(): Promise<void>;
}

function parseLine(line: string): StoredFollowUp[] {
  try {
    return [StoredFollowUpSchema.parse(JSON.parse(line))];
  } catch {
    console.warn(`${STATE_LOG_PREFIX} left out an unreadable queued message`);
    return [];
  }
}

function* storedLines(bytes: Buffer): Generator<string> {
  let start = 0;
  while (start < bytes.length) {
    const lineBreak = bytes.indexOf(LINE_BREAK, start);
    const end = lineBreak < 0 ? bytes.length : lineBreak;
    yield bytes.toString(STATE_FILE_ENCODING, start, end);
    start = end + LINE_BREAK.length;
  }
}

function* linesOf(followUps: readonly StoredFollowUp[]): Generator<string> {
  for (const followUp of followUps) {
    yield `${JSON.stringify(followUp)}${LINE_BREAK}`;
  }
}

export function createQueueFile(filePath: string): QueueFile {
  let next: readonly StoredFollowUp[] | undefined;
  let writing = Promise.resolve();

  async function writeNext(): Promise<void> {
    if (next === undefined) return;
    const followUps = next;
    next = undefined;
    try {
      await mkdir(dirname(filePath), { recursive: true });
      await writeFileWhole(filePath, linesOf(followUps));
    } catch (err) {
      console.warn(`${STATE_LOG_PREFIX} queue write failed: ${String(err)}`);
    }
  }

  return {
    read: async () => {
      const bytes = await readFile(filePath).catch(() => Buffer.alloc(0));
      return [...storedLines(bytes)].flatMap(parseLine);
    },
    write: (followUps) => {
      const isWaiting = next !== undefined;
      next = followUps;
      if (!isWaiting) writing = writing.then(writeNext);
    },
    flush: () => writing,
  };
}
