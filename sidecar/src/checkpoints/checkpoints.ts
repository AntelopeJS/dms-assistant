import { randomUUID } from "node:crypto";
import path from "node:path";
import { parseUnifiedDiff } from "../agent/line-diff.js";
import type { ChangeSetState, TypecheckOutcome } from "../constants/audit.js";
import {
  CHECKPOINTS_LOG_PREFIX,
  MS_PER_DAY,
} from "../constants/checkpoints.js";
import type { DiffHunkType } from "../protocol/events.js";
import {
  type ChangeSetStore,
  type ErasedPerson,
  eraseFrom,
} from "../state/change-sets.js";
import type { GenerationMode } from "../state/settings-types.js";
import type {
  ChangeSetActor,
  ChangeSetFile,
  ChangeSetRecord,
  ChangeSetSummary,
  ProviderName,
} from "../state/types.js";
import type { ShadowGit } from "./shadow-git.js";
import { pathsOf, type Plan, planSteps, redoStep, undoStep } from "./steps.js";

/** Everything a change set records besides the files, known at turn end. */
export interface TurnChangeMeta {
  conversationId: string;
  title: string;
  agent: ProviderName;
  scope: GenerationMode;
  isAutoFix: boolean;
  asker?: ChangeSetActor;
  approvalsNeeded: number;
  builderOps: number;
  typecheck: TypecheckOutcome;
  pagePath?: string;
}

/** One turn's window on the work tree. */
export interface TurnCheckpoint {
  /** Resolves once the "before" snapshot exists; mutating tools await it. */
  ready(): Promise<void>;
  /** Snapshots again and records the difference, or nothing if none. */
  finish(meta: TurnChangeMeta): Promise<ChangeSetRecord | null>;
}

interface ChangeSetFileDetail extends ChangeSetFile {
  hunks: DiffHunkType[];
  isBinary: boolean;
}

interface UndoConflict {
  changeSetId: string;
  number: number;
  title: string;
  files: string[];
}

interface UndoOverlaps {
  alone: string[];
  withLater: string[];
}

interface UndoPreview {
  changeSetId: string;
  files: string[];
  conflicts: UndoConflict[];
  overlaps: UndoOverlaps;
}

export const CHANGE_SET_ERRORS = {
  NOT_FOUND: "not_found",
  WRONG_STATE: "wrong_state",
  UNAVAILABLE: "unavailable",
  OVERLAPS: "overlaps",
} as const;
export type ChangeSetErrorCode =
  (typeof CHANGE_SET_ERRORS)[keyof typeof CHANGE_SET_ERRORS];

/** What an action on a change set that does not exist answers. */
export const UNKNOWN_CHANGE_SET_MESSAGE = "Unknown change set.";

export class ChangeSetActionError extends Error {
  constructor(
    readonly code: ChangeSetErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface Checkpoints {
  isAvailable(): boolean;
  /** Finds git, prepares the shadow repository and prunes old change sets. */
  start(retentionDays: number): Promise<void>;
  beginTurn(conversationId: string): TurnCheckpoint;
  all(): ChangeSetRecord[];
  get(id: string): ChangeSetRecord | null;
  forConversation(conversationId: string): ChangeSetSummary[];
  fileDetails(id: string): Promise<ChangeSetFileDetail[]>;
  /**
   * The change set's files, the later applied sets on them that `shows`
   * accepts, and the files whose later lines overlap the undone ones.
   */
  undoPreview(
    id: string,
    shows: (later: ChangeSetRecord) => boolean,
  ): Promise<UndoPreview>;
  /**
   * Undoes the change set, after the later applied sets on its files that
   * `takesLater` accepts, newest first. Keeps every line written since, by a
   * set or by a person. When some of them overlap the undone lines, it changes
   * nothing and is refused, unless `dropsOverlaps`.
   */
  undo(
    id: string,
    takesLater: (later: ChangeSetRecord) => boolean,
    actor?: ChangeSetActor,
    dropsOverlaps?: boolean,
  ): Promise<ChangeSetRecord[]>;
  /** Makes the change set's changes again, keeping the lines written since. Refused when they overlap. */
  redo(id: string, actor?: ChangeSetActor): Promise<ChangeSetRecord[]>;
  setTypecheck(id: string, outcome: TypecheckOutcome): ChangeSetRecord | null;
  /**
   * Removes the person's name and id from every change set, readable or set
   * aside, and answers the ids of the readable ones it changed. A turn still
   * running records its change set without them. Needs no git.
   * Runs on the lock, after every undo and redo queued before it, so none of
   * them writes the person back.
   */
  eraseActor(person: ErasedPerson): Promise<string[]>;
  /** Resolves once every change set is written to disk. */
  flush(): Promise<void>;
}

export interface CheckpointsDeps {
  git: ShadowGit;
  store: ChangeSetStore;
}

interface RunningTurn {
  isOverlapped: boolean;
  /** Who was erased while it ran. */
  erased: ErasedPerson[];
}

interface CheckpointsState extends CheckpointsDeps {
  isAvailable: boolean;
  lock: Promise<unknown>;
  running: Set<RunningTurn>;
}

const NO_OP_CHECKPOINT: TurnCheckpoint = {
  ready: () => Promise.resolve(),
  finish: () => Promise.resolve(null),
};

/**
 * One task at a time: snapshots share one shadow index, and an undo reads the
 * recorded sets, so a turn's set is recorded before the next task starts.
 */
function serialize<T>(
  state: CheckpointsState,
  task: () => Promise<T>,
): Promise<T> {
  const run = state.lock.then(task, task);
  state.lock = run.catch(() => undefined);
  return run;
}

export function toSummary(record: ChangeSetRecord): ChangeSetSummary {
  const {
    beforeTree: _before,
    afterTree: _after,
    pagePath: _page,
    stateLog: _log,
    askedById: _askedById,
    stateChangedById: _stateChangedById,
    ...summary
  } = record;
  return summary;
}

function sum(files: ChangeSetFile[], key: "added" | "removed"): number {
  return files.reduce((total, file) => total + file[key], 0);
}

function buildRecord(
  state: CheckpointsState,
  meta: TurnChangeMeta,
  trees: [string, string],
  files: ChangeSetFile[],
  isOverlapped: boolean,
): ChangeSetRecord {
  const { asker, ...recorded } = meta;
  return {
    id: randomUUID(),
    number: state.store.nextNumber(),
    ...recorded,
    askedBy: asker?.name,
    askedById: asker?.userId,
    createdAtMs: Date.now(),
    overlapped: isOverlapped,
    files,
    added: sum(files, "added"),
    removed: sum(files, "removed"),
    state: "applied",
    beforeTree: trees[0],
    afterTree: trees[1],
  };
}

async function recordTurn(
  state: CheckpointsState,
  before: string,
  meta: TurnChangeMeta,
  turn: RunningTurn,
): Promise<ChangeSetRecord | null> {
  const after = await state.git.snapshot();
  const files = await state.git.changedFiles(before, after);
  if (files.length === 0) return null;
  const record = buildRecord(
    state,
    meta,
    [before, after],
    files,
    turn.isOverlapped,
  );
  await state.git.keep(record.id, before, after);
  for (const person of turn.erased) eraseFrom(record, person);
  state.store.add(record);
  return record;
}

function markOverlaps(state: CheckpointsState, turn: RunningTurn): void {
  if (state.running.size === 0) return;
  turn.isOverlapped = true;
  for (const other of state.running) other.isOverlapped = true;
}

function beginTurn(state: CheckpointsState): TurnCheckpoint {
  if (!state.isAvailable) return NO_OP_CHECKPOINT;
  const turn: RunningTurn = { isOverlapped: false, erased: [] };
  markOverlaps(state, turn);
  state.running.add(turn);
  const before = serialize(state, () => state.git.snapshot());
  before.catch(() => undefined);
  return {
    ready: () =>
      before.then(
        () => undefined,
        () => undefined,
      ),
    finish: async (meta) => {
      try {
        const tree = await before;
        return await serialize(state, () =>
          recordTurn(state, tree, meta, turn),
        );
      } catch (err) {
        console.warn(
          `${CHECKPOINTS_LOG_PREFIX} snapshot failed: ${String(err)}`,
        );
        return null;
      } finally {
        state.running.delete(turn);
      }
    },
  };
}

function requireRecord(state: CheckpointsState, id: string): ChangeSetRecord {
  const record = state.store.get(id);
  if (record === null) {
    throw new ChangeSetActionError(
      CHANGE_SET_ERRORS.NOT_FOUND,
      UNKNOWN_CHANGE_SET_MESSAGE,
    );
  }
  return record;
}

function requireState(record: ChangeSetRecord, expected: ChangeSetState): void {
  if (record.state === expected) return;
  throw new ChangeSetActionError(
    CHANGE_SET_ERRORS.WRONG_STATE,
    `Change set #${record.number} is already ${record.state}.`,
  );
}

/** Later change sets, still applied, that touch a file of this one. */
function laterConflicts(
  state: CheckpointsState,
  record: ChangeSetRecord,
): ChangeSetRecord[] {
  const files = new Set(pathsOf(record));
  return state.store
    .all()
    .filter(
      (other) =>
        other.number > record.number &&
        other.state === "applied" &&
        other.files.some((file) => files.has(file.path)),
    )
    .sort((a, b) => b.number - a.number);
}

function requireNoOverlap(
  plan: Plan,
  record: ChangeSetRecord,
  done: "undone" | "redone",
): void {
  if (plan.overlaps.length === 0) return;
  throw new ChangeSetActionError(
    CHANGE_SET_ERRORS.OVERLAPS,
    `Later changes overlap change set #${record.number} in ${plan.overlaps.join(", ")}. Nothing was ${done}.`,
  );
}

async function undoOverlaps(
  state: CheckpointsState,
  record: ChangeSetRecord,
  later: ChangeSetRecord[],
): Promise<UndoOverlaps> {
  if (!state.isAvailable) return { alone: [], withLater: [] };
  const alone = await planSteps(state.git, [undoStep(record)]);
  if (later.length === 0) {
    return { alone: alone.overlaps, withLater: alone.overlaps };
  }
  const together = await planSteps(state.git, [...later, record].map(undoStep));
  return { alone: alone.overlaps, withLater: together.overlaps };
}

async function undoPreview(
  state: CheckpointsState,
  id: string,
  shows: (later: ChangeSetRecord) => boolean,
): Promise<UndoPreview> {
  return serialize(state, async () => {
    const record = requireRecord(state, id);
    const files = new Set(pathsOf(record));
    const later = laterConflicts(state, record).filter(shows);
    return {
      changeSetId: id,
      files: pathsOf(record),
      conflicts: later.map((other) => ({
        changeSetId: other.id,
        number: other.number,
        title: other.title,
        files: pathsOf(other).filter((file) => files.has(file)),
      })),
      overlaps: await undoOverlaps(state, record, later),
    };
  });
}

function markState(
  state: CheckpointsState,
  record: ChangeSetRecord,
  next: ChangeSetState,
  actor: ChangeSetActor | undefined,
): ChangeSetRecord {
  const atMs = Date.now();
  const change = { state: next, atMs, by: actor?.name, byId: actor?.userId };
  return (
    state.store.update(record.id, {
      state: next,
      stateChangedAtMs: atMs,
      stateChangedBy: actor?.name,
      stateChangedById: actor?.userId,
      stateLog: [...(record.stateLog ?? []), change],
    }) ?? record
  );
}

function assertAvailable(state: CheckpointsState): void {
  if (state.isAvailable) return;
  throw new ChangeSetActionError(
    CHANGE_SET_ERRORS.UNAVAILABLE,
    "Change sets are off: git is not installed.",
  );
}

async function undo(
  state: CheckpointsState,
  id: string,
  takesLater: (later: ChangeSetRecord) => boolean,
  actor: ChangeSetActor | undefined,
  dropsOverlaps: boolean,
): Promise<ChangeSetRecord[]> {
  assertAvailable(state);
  return serialize(state, async () => {
    const record = requireRecord(state, id);
    requireState(record, "applied");
    const targets = [
      ...laterConflicts(state, record).filter(takesLater),
      record,
    ];
    const plan = await planSteps(state.git, targets.map(undoStep));
    if (!dropsOverlaps) requireNoOverlap(plan, record, "undone");
    await state.git.write(plan.changed);
    return targets.map((target) => markState(state, target, "undone", actor));
  });
}

async function redo(
  state: CheckpointsState,
  id: string,
  actor: ChangeSetActor | undefined,
): Promise<ChangeSetRecord[]> {
  assertAvailable(state);
  return serialize(state, async () => {
    const record = requireRecord(state, id);
    requireState(record, "undone");
    const plan = await planSteps(state.git, [redoStep(record)]);
    requireNoOverlap(plan, record, "redone");
    await state.git.write(plan.changed);
    return [markState(state, record, "applied", actor)];
  });
}

async function fileDetails(
  state: CheckpointsState,
  id: string,
): Promise<ChangeSetFileDetail[]> {
  const record = requireRecord(state, id);
  if (!state.isAvailable) {
    return record.files.map((file) => ({
      ...file,
      hunks: [],
      isBinary: false,
    }));
  }
  return Promise.all(
    record.files.map(async (file) => {
      const diff = await state.git
        .fileDiff(record.beforeTree, record.afterTree, file.path)
        .catch(() => ({ text: "", isBinary: false }));
      return {
        ...file,
        hunks: parseUnifiedDiff(diff.text).hunks,
        isBinary: diff.isBinary,
      };
    }),
  );
}

function eraseActor(
  state: CheckpointsState,
  person: ErasedPerson,
): Promise<string[]> {
  return serialize(state, async () => {
    for (const turn of state.running) turn.erased.push(person);
    return state.store.eraseActor(person);
  });
}

/**
 * Drops expired checkpoints, then runs the gc on the serialization lock so a
 * flush (and a test's cleanup) waits for it.
 */
async function pruneExpired(state: CheckpointsState, retentionDays: number) {
  const cutoff = Date.now() - retentionDays * MS_PER_DAY;
  const expired = state.store.all().filter((c) => c.createdAtMs < cutoff);
  if (expired.length === 0) return;
  for (const record of expired) await state.git.drop(record.id);
  state.store.remove(expired.map((record) => record.id));
  void serialize(state, () => state.git.prune()).catch(() => undefined);
}

async function start(state: CheckpointsState, retentionDays: number) {
  await state.store.load();
  if (!(await state.git.isInstalled())) return;
  try {
    await state.git.init();
    state.isAvailable = true;
    await pruneExpired(state, retentionDays);
  } catch (err) {
    console.warn(`${CHECKPOINTS_LOG_PREFIX} unavailable: ${String(err)}`);
  }
}

export function createCheckpoints(deps: CheckpointsDeps): Checkpoints {
  const state: CheckpointsState = {
    ...deps,
    isAvailable: false,
    lock: Promise.resolve(),
    running: new Set(),
  };
  return {
    isAvailable: () => state.isAvailable,
    start: (retentionDays) => start(state, retentionDays),
    beginTurn: () => beginTurn(state),
    all: () => state.store.all(),
    get: (id) => state.store.get(id),
    forConversation: (conversationId) =>
      state.store
        .all()
        .filter((c) => c.conversationId === conversationId)
        .map(toSummary),
    fileDetails: (id) => fileDetails(state, id),
    undoPreview: (id, shows) => undoPreview(state, id, shows),
    undo: (id, takesLater, actor, dropsOverlaps = false) =>
      undo(state, id, takesLater, actor, dropsOverlaps),
    redo: (id, actor) => redo(state, id, actor),
    flush: async () => {
      await state.lock;
      await state.store.flush();
    },
    setTypecheck: (id, outcome) =>
      state.store.update(id, { typecheck: outcome }),
    eraseActor: (person) => eraseActor(state, person),
  };
}

/** Where the shadow repository lives and what it leaves out. */
export function checkpointExcludes(stateDir: string, root: string): string[] {
  const relative = path.relative(root, stateDir);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return [];
  return [relative.split(path.sep).join("/")];
}
