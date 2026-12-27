import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import {
  STATE_DEBOUNCE_MS,
  STATE_FILE_ENCODING,
  STATE_INITIAL,
  STATE_LOG_PREFIX,
  STATE_WRITE_REST_FACTOR,
  STATE_WRITE_REST_MAX_MS,
} from "../constants/state.js";
import { writeFileWhole } from "./atomic-file.js";
import { StoredConversationSchema } from "./stored-schemas.js";
import type { StoredState } from "./types.js";

export interface CreateStoreOptions {
  filePath: string;
  debounceMs?: number;
}

export interface Store {
  read(): Promise<StoredState>;
  write(state: StoredState): void;
  flush(): Promise<void>;
  /** The ids of the stored conversations the last `read` set aside: this version cannot read them, and writes them back as they were. */
  setAsideIds(): string[];
  /** The ids of the set-aside conversations whose stored `ownerId` is `ownerId`. */
  setAsideOwnedBy(ownerId: string): string[];
  /** Stops writing back the set-aside conversation `id`: the next write leaves it out. */
  dropSetAside(id: string): void;
}

const OwnedEntrySchema = z.object({ ownerId: z.string() });

const StateFileSchema = z.object({
  conversations: z.record(z.string(), z.unknown()),
  deleted: z.record(z.string(), z.number()).optional().catch(undefined),
});

type StoredEntries = z.infer<typeof StateFileSchema>["conversations"];

interface StoreState {
  filePath: string;
  debounceMs: number;
  pending: StoredState | null;
  timer: NodeJS.Timeout | null;
  /** The last write queued: writes run one after the other. */
  inflight: Promise<void> | null;
  restUntilMs: number;
  /** The stored conversations this version cannot read, written back as they were. */
  unreadable: StoredEntries;
}

/** A state file as read: what this version uses, and the entries it keeps aside. */
interface ReadStateFile {
  state: StoredState;
  unreadable: StoredEntries;
}

const NOTHING_READ: ReadStateFile = { state: STATE_INITIAL, unreadable: {} };

function readConversations(
  stored: StoredEntries,
  deleted: StoredState["deleted"],
): ReadStateFile {
  const conversations: StoredState["conversations"] = {};
  const unreadable: StoredEntries = {};
  for (const [id, entry] of Object.entries(stored)) {
    const parsed = StoredConversationSchema.safeParse(entry);
    if (parsed.success) conversations[id] = parsed.data;
    else unreadable[id] = entry;
  }
  const dropped = Object.keys(unreadable);
  if (dropped.length > 0) {
    console.warn(
      `${STATE_LOG_PREFIX} set aside ${dropped.length} stored conversation(s) of another shape: ${dropped.join(", ")}`,
    );
  }
  const state: StoredState = { conversations };
  if (deleted !== undefined) state.deleted = deleted;
  return { state, unreadable };
}

function parseStateContents(raw: string): ReadStateFile {
  try {
    const parsed = StateFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return NOTHING_READ;
    return readConversations(parsed.data.conversations, parsed.data.deleted);
  } catch {
    return NOTHING_READ;
  }
}

async function readStateFile(filePath: string): Promise<ReadStateFile> {
  try {
    const raw = await readFile(filePath, STATE_FILE_ENCODING);
    return parseStateContents(raw);
  } catch (err) {
    const isMissing =
      err instanceof Error && "code" in err && err.code === "ENOENT";
    if (isMissing) return NOTHING_READ;
    console.warn(`${STATE_LOG_PREFIX} read failed: ${String(err)}`);
    return NOTHING_READ;
  }
}

async function readState(state: StoreState): Promise<StoredState> {
  const read = await readStateFile(state.filePath);
  state.unreadable = read.unreadable;
  return read.state;
}

/**
 * The state file's text, one conversation at a time: the writer writes each
 * piece before it asks for the next, so the sidecar answers its sockets while a
 * large history is saved. A conversation that changes meanwhile is written as
 * it is at its turn, and its change queues the next save.
 */
function* stateFileText({
  conversations,
  deleted,
}: z.input<typeof StateFileSchema>): Generator<string> {
  yield '{"conversations": {';
  let separator = "\n";
  for (const [id, conversation] of Object.entries(conversations)) {
    yield `${separator}${JSON.stringify(id)}: ${JSON.stringify(conversation)}`;
    separator = ",\n";
  }
  yield "\n}";
  if (deleted !== undefined) yield `,\n"deleted": ${JSON.stringify(deleted)}`;
  yield "}\n";
}

async function persistState(
  state: StoreState,
  next: StoredState,
): Promise<void> {
  await mkdir(dirname(state.filePath), { recursive: true });
  const conversations = { ...state.unreadable, ...next.conversations };
  await writeFileWhole(
    state.filePath,
    stateFileText({ conversations, deleted: next.deleted }),
  );
}

function clearTimer(state: StoreState): void {
  if (state.timer === null) return;
  clearTimeout(state.timer);
  state.timer = null;
}

async function drainPending(state: StoreState): Promise<void> {
  const next = state.pending;
  if (next === null) return;
  state.pending = null;
  const startedAtMs = performance.now();
  try {
    await persistState(state, next);
  } catch (err) {
    console.warn(`${STATE_LOG_PREFIX} write failed: ${String(err)}`);
  }
  const endedAtMs = performance.now();
  state.restUntilMs =
    endedAtMs +
    Math.min(
      (endedAtMs - startedAtMs) * STATE_WRITE_REST_FACTOR,
      STATE_WRITE_REST_MAX_MS,
    );
}

async function queueDrain(state: StoreState): Promise<void> {
  const drain =
    state.inflight?.then(() => drainPending(state)) ?? drainPending(state);
  state.inflight = drain;
  await drain;
  if (state.inflight === drain) state.inflight = null;
}

function scheduleWrite(state: StoreState): void {
  if (state.timer !== null) return;
  const restMs = state.restUntilMs - performance.now();
  state.timer = setTimeout(
    () => {
      state.timer = null;
      void queueDrain(state);
    },
    Math.max(state.debounceMs, restMs),
  );
}

function enqueueWrite(state: StoreState, next: StoredState): void {
  state.pending = next;
  scheduleWrite(state);
}

async function flushStore(state: StoreState): Promise<void> {
  clearTimer(state);
  await queueDrain(state);
}

export function createStore(options: CreateStoreOptions): Store {
  const state: StoreState = {
    filePath: options.filePath,
    debounceMs: options.debounceMs ?? STATE_DEBOUNCE_MS,
    pending: null,
    timer: null,
    inflight: null,
    restUntilMs: 0,
    unreadable: {},
  };
  return {
    read: () => readState(state),
    write: (next) => enqueueWrite(state, next),
    flush: () => flushStore(state),
    setAsideIds: () => Object.keys(state.unreadable),
    setAsideOwnedBy: (ownerId) =>
      Object.entries(state.unreadable)
        .filter(
          ([, entry]) =>
            OwnedEntrySchema.safeParse(entry).data?.ownerId === ownerId,
        )
        .map(([id]) => id),
    dropSetAside: (id) => {
      delete state.unreadable[id];
    },
  };
}
