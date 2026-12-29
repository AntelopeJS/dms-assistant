import {
  MAX_QUEUED_BYTES,
  MAX_USER_QUEUED_BYTES,
} from "../constants/attachments.js";
import type { QueuedItemType } from "../protocol/messages.js";
import { MAX_QUEUED_MESSAGES } from "../protocol/messages.js";
import {
  createQueueFile,
  type QueueFile,
  type StoredFollowUp,
} from "../state/queue-file.js";
import type { SocketSender } from "./host-socket-registry.js";

/** What the queues of every conversation may hold together. */
export interface QueueLimits {
  /** Bytes one user's queued messages may hold, their attachments included. */
  userBytes: number;
  /** Bytes every user's queued messages may hold together. */
  totalBytes: number;
}

export interface PendingQueueStore {
  /**
   * Adds an item asked for by `userId`; false, the queue unchanged, when the
   * conversation holds its most messages or the item passes a byte limit.
   */
  enqueue: (
    conversationId: string,
    item: QueuedFollowUp,
    userId: string,
  ) => boolean;
  cancel: (conversationId: string, id: string) => void;
  /** Rewrites a not-yet-started item, unless it is `gone` already or the new text passes a byte limit (`full`). */
  update: (
    conversationId: string,
    id: string,
    content: string,
  ) => "updated" | "gone" | "full";
  /** Moves a not-yet-started item to `toIndex` (clamped). */
  move: (conversationId: string, id: string, toIndex: number) => boolean;
  shift: (conversationId: string) => QueuedFollowUp | null;
  get: (conversationId: string) => QueuedItemType[];
  clear: (conversationId: string) => void;
  /**
   * Single-writer guard: exactly one drain runs per conversation. tryStartDrain
   * acquires it (false if a drain is already active); endDrain releases it. This
   * is what keeps the server the sole authority over dequeue — a reconnecting or
   * racing client can never start a parallel drain and double-run an item.
   */
  tryStartDrain: (conversationId: string) => boolean;
  endDrain: (conversationId: string) => void;
  /** Resolves once no drain of the conversation is active. */
  whenDrained: (conversationId: string) => Promise<void>;
  /** Whether a turn, its safety net or a queue runs in any conversation. */
  isDraining: () => boolean;
  /**
   * Takes back the messages `filePath` holds for the conversations `isKept`
   * accepts, then saves every change of the queues there. Called once, before
   * the first chat connects. No message runs until its owner asks for a turn.
   */
  keepIn: (
    filePath: string,
    isKept: (conversationId: string) => boolean,
  ) => Promise<void>;
  /** Resolves once the last change of the queues is on disk. */
  flush: () => Promise<void>;
}

/**
 * A follow-up, and the chat that already shows it: that of the sender of an
 * immediate message, which waits here only because a turn was still ending.
 */
export type QueuedFollowUp = QueuedItemType & { shownBy?: SocketSender };

interface QueueEntry {
  item: QueuedFollowUp;
  userId: string;
  bytes: number;
}

function bytesOf(conversationId: string, item: QueuedFollowUp): number {
  const { attachments = [], shownBy: _shownBy, ...rest } = item;
  const files = attachments.flatMap(({ name, mimeType, data }) => [
    name,
    mimeType,
    data,
  ]);
  return [conversationId, JSON.stringify(rest), ...files].reduce(
    (total, text) => total + Buffer.byteLength(text),
    0,
  );
}

function followUpsOf(
  queues: ReadonlyMap<string, readonly QueueEntry[]>,
): StoredFollowUp[] {
  return [...queues].flatMap(([conversationId, entries]) =>
    entries.map(({ item: { shownBy: _shownBy, ...item }, userId }) => ({
      conversationId,
      userId,
      item,
    })),
  );
}

/**
 * The server owns each conversation's follow-up queue. Because the server is
 * the only writer that dequeues, follow-ups survive a client reconnect/switch
 * without being lost or run twice, and a restart once `keepIn` names a file.
 */
export function createPendingQueueStore(
  limits: QueueLimits = {
    userBytes: MAX_USER_QUEUED_BYTES,
    totalBytes: MAX_QUEUED_BYTES,
  },
): PendingQueueStore {
  const byConversation = new Map<string, QueueEntry[]>();
  const draining = new Map<string, Array<() => void>>();
  let file: QueueFile | undefined;
  const save = (): void => file?.write(followUpsOf(byConversation));
  const hasRoomFor = (added: QueueEntry, replaced?: QueueEntry): boolean => {
    const kept = [...byConversation.values()]
      .flat()
      .filter((entry) => entry !== replaced);
    const heldBy = (entries: readonly QueueEntry[]): number =>
      entries.reduce((total, entry) => total + entry.bytes, added.bytes);
    return (
      heldBy(kept) <= limits.totalBytes &&
      heldBy(kept.filter((entry) => entry.userId === added.userId)) <=
        limits.userBytes
    );
  };
  return {
    enqueue: (conversationId, item, userId) => {
      const entries = byConversation.get(conversationId) ?? [];
      const bytes = bytesOf(conversationId, item);
      const entry = { item, userId, bytes };
      if (entries.length >= MAX_QUEUED_MESSAGES || !hasRoomFor(entry)) {
        return false;
      }
      byConversation.set(conversationId, [...entries, entry]);
      save();
      return true;
    },
    cancel: (conversationId, id) => {
      const entries = byConversation.get(conversationId);
      if (entries === undefined) return;
      const next = entries.filter((entry) => entry.item.id !== id);
      if (next.length === 0) byConversation.delete(conversationId);
      else byConversation.set(conversationId, next);
      save();
    },
    update: (conversationId, id, content) => {
      const entry = byConversation
        .get(conversationId)
        ?.find((candidate) => candidate.item.id === id);
      if (entry === undefined) return "gone";
      const bytes = bytesOf(conversationId, { ...entry.item, content });
      if (!hasRoomFor({ ...entry, bytes }, entry)) return "full";
      entry.item.content = content;
      entry.bytes = bytes;
      save();
      return "updated";
    },
    move: (conversationId, id, toIndex) => {
      const entries = byConversation.get(conversationId);
      const from = entries?.findIndex((entry) => entry.item.id === id) ?? -1;
      if (entries === undefined || from < 0) return false;
      const entry = entries[from];
      if (entry === undefined) return false;
      entries.splice(from, 1);
      entries.splice(Math.min(toIndex, entries.length), 0, entry);
      save();
      return true;
    },
    shift: (conversationId) => {
      const entries = byConversation.get(conversationId);
      const head = entries?.shift();
      if (entries?.length === 0) byConversation.delete(conversationId);
      if (head === undefined) return null;
      save();
      return head.item;
    },
    get: (conversationId) =>
      (byConversation.get(conversationId) ?? []).map(
        ({ item: { shownBy: _shownBy, ...item } }) => item,
      ),
    clear: (conversationId) => {
      if (byConversation.delete(conversationId)) save();
    },
    tryStartDrain: (conversationId) => {
      if (draining.has(conversationId)) return false;
      draining.set(conversationId, []);
      return true;
    },
    endDrain: (conversationId) => {
      const waiters = draining.get(conversationId) ?? [];
      draining.delete(conversationId);
      for (const resolve of waiters) resolve();
    },
    whenDrained: (conversationId) => {
      const waiters = draining.get(conversationId);
      if (waiters === undefined) return Promise.resolve();
      return new Promise((resolve) => waiters.push(resolve));
    },
    isDraining: () => draining.size > 0,
    keepIn: async (filePath, isKept) => {
      file = createQueueFile(filePath);
      const stored = await file.read();
      for (const { conversationId, userId, item } of stored) {
        if (!isKept(conversationId)) continue;
        const entries = byConversation.get(conversationId) ?? [];
        const bytes = bytesOf(conversationId, item);
        byConversation.set(conversationId, [
          ...entries,
          { item, userId, bytes },
        ]);
      }
      if (stored.length > 0) save();
    },
    flush: () => file?.flush() ?? Promise.resolve(),
  };
}
