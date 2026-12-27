import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { CHECKPOINTS_LOG_PREFIX } from "../constants/checkpoints.js";
import { STATE_FILE_ENCODING, STATE_JSON_INDENT } from "../constants/state.js";
import { writeFileWhole } from "./atomic-file.js";
import { ChangeSetRecordSchema } from "./stored-schemas.js";
import type { ChangeSetRecord } from "./types.js";

const FIRST_CHANGE_SET_NUMBER = 1;

interface ChangeSetFileContents {
  nextNumber: number;
  changeSets: ChangeSetRecord[];
}

/** Who a deleted account was: the id change sets record, and the email they fall back to for a nameless account. */
export interface ErasedPerson {
  userId: string;
  email: string;
}

interface ActorFields {
  askedBy?: string;
  askedById?: string;
  stateChangedBy?: string;
  stateChangedById?: string;
  stateLog?: { by?: string; byId?: string }[];
}

const ActorFieldsSchema: z.ZodType<ActorFields> = z.looseObject({
  askedBy: z.string().optional(),
  askedById: z.string().optional(),
  stateChangedBy: z.string().optional(),
  stateChangedById: z.string().optional(),
  stateLog: z
    .array(
      z.looseObject({
        by: z.string().optional(),
        byId: z.string().optional(),
      }),
    )
    .optional(),
});

/** Every recorded change set, oldest first, persisted next to the transcripts. */
export interface ChangeSetStore {
  load(): Promise<void>;
  all(): ChangeSetRecord[];
  get(id: string): ChangeSetRecord | null;
  nextNumber(): number;
  add(record: ChangeSetRecord): void;
  update(id: string, patch: Partial<ChangeSetRecord>): ChangeSetRecord | null;
  remove(ids: readonly string[]): void;
  /**
   * Removes the person's name and id from every readable record and every one
   * set aside whose actor fields parse, in place. Answers the ids of the
   * readable records it changed.
   */
  eraseActor(person: ErasedPerson): string[];
  flush(): Promise<void>;
}

interface StoreState {
  filePath: string;
  contents: ChangeSetFileContents;
  /** The stored records this version cannot read, written back as they were. */
  unreadable: unknown[];
  inflight: Promise<void>;
}

/** A change-set file as read: what this version uses, and the records it keeps aside. */
interface ReadChangeSetFile {
  contents: ChangeSetFileContents;
  unreadable: unknown[];
}

function nothingRead(): ReadChangeSetFile {
  return {
    contents: { nextNumber: FIRST_CHANGE_SET_NUMBER, changeSets: [] },
    unreadable: [],
  };
}

const ChangeSetFileSchema = z.object({
  nextNumber: z.number().optional().catch(undefined),
  changeSets: z.array(z.unknown()),
});

function parseContents(raw: string): ReadChangeSetFile {
  try {
    const parsed = ChangeSetFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return nothingRead();
    const changeSets: ChangeSetRecord[] = [];
    const unreadable: unknown[] = [];
    for (const entry of parsed.data.changeSets) {
      const record = ChangeSetRecordSchema.safeParse(entry);
      if (record.success) changeSets.push(record.data);
      else unreadable.push(entry);
    }
    if (unreadable.length > 0) {
      console.warn(
        `${CHECKPOINTS_LOG_PREFIX} set aside ${unreadable.length} stored change set(s) of another shape`,
      );
    }
    const nextNumber =
      parsed.data.nextNumber ??
      parsed.data.changeSets.length + FIRST_CHANGE_SET_NUMBER;
    return { contents: { nextNumber, changeSets }, unreadable };
  } catch {
    return nothingRead();
  }
}

async function readContents(filePath: string): Promise<ReadChangeSetFile> {
  try {
    return parseContents(await readFile(filePath, STATE_FILE_ENCODING));
  } catch {
    return nothingRead();
  }
}

/** Queues the write behind the previous one so two quick changes land in order. */
function persist(state: StoreState): void {
  const { nextNumber, changeSets } = state.contents;
  const json = JSON.stringify(
    { nextNumber, changeSets: [...changeSets, ...state.unreadable] },
    null,
    STATE_JSON_INDENT,
  );
  state.inflight = state.inflight
    .then(async () => {
      await mkdir(dirname(state.filePath), { recursive: true });
      await writeFileWhole(state.filePath, json);
    })
    .catch((err: unknown) => {
      console.warn(`${CHECKPOINTS_LOG_PREFIX} write failed: ${String(err)}`);
    });
}

function namesPerson(
  name: string | undefined,
  id: string | undefined,
  person: ErasedPerson,
): boolean {
  return id === person.userId || name === person.email;
}

/** Removes the person's name and id from what the record says of who asked for it and who undid it. Answers whether it named them. */
export function eraseFrom(holder: ActorFields, person: ErasedPerson): boolean {
  let isChanged = false;
  if (namesPerson(holder.askedBy, holder.askedById, person)) {
    delete holder.askedBy;
    delete holder.askedById;
    isChanged = true;
  }
  if (namesPerson(holder.stateChangedBy, holder.stateChangedById, person)) {
    delete holder.stateChangedBy;
    delete holder.stateChangedById;
    isChanged = true;
  }
  for (const change of holder.stateLog ?? []) {
    if (!namesPerson(change.by, change.byId, person)) continue;
    delete change.by;
    delete change.byId;
    isChanged = true;
  }
  return isChanged;
}

function eraseSetAside(state: StoreState, person: ErasedPerson): boolean {
  let isChanged = false;
  state.unreadable = state.unreadable.map((entry) => {
    const parsed = ActorFieldsSchema.safeParse(entry);
    if (!parsed.success || !eraseFrom(parsed.data, person)) return entry;
    isChanged = true;
    return parsed.data;
  });
  return isChanged;
}

export function createChangeSetStore(filePath: string): ChangeSetStore {
  const state: StoreState = {
    filePath,
    ...nothingRead(),
    inflight: Promise.resolve(),
  };
  return {
    load: async () => {
      const read = await readContents(filePath);
      state.contents = read.contents;
      state.unreadable = read.unreadable;
    },
    all: () => [...state.contents.changeSets],
    get: (id) => state.contents.changeSets.find((c) => c.id === id) ?? null,
    nextNumber: () => state.contents.nextNumber,
    add(record) {
      state.contents.changeSets.push(record);
      state.contents.nextNumber = record.number + 1;
      persist(state);
    },
    update(id, patch) {
      const record = state.contents.changeSets.find((c) => c.id === id);
      if (record === undefined) return null;
      Object.assign(record, patch);
      persist(state);
      return record;
    },
    remove(ids) {
      state.contents.changeSets = state.contents.changeSets.filter(
        (c) => !ids.includes(c.id),
      );
      persist(state);
    },
    eraseActor(person) {
      const erased = state.contents.changeSets
        .filter((record) => eraseFrom(record, person))
        .map((record) => record.id);
      const isSetAsideChanged = eraseSetAside(state, person);
      if (erased.length > 0 || isSetAsideChanged) persist(state);
      return erased;
    },
    flush: () => state.inflight,
  };
}
