import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { Logging } from "@antelopejs/interface-core/logging";
import type { StoredSchedule } from "../db";
import {
  type PausedReason,
  PROMPTS_LOG_PREFIX,
  RUN_MIN_SPACING_MS,
  RUNS_IN_FLIGHT_MAX,
  SCHEDULER_LEASE_TTL_MS,
  SCHEDULER_TICK_MS,
} from "../constants/prompts";
import type { NoticeTarget, ScheduleNotice } from "./notifications";
import type { RunJob, RunResult } from "./run";
import { compactSchedule, isRunLive, nextRunAfter } from "./schedule-record";
import {
  freshRevision,
  type LeaseStore,
  type PromptStore,
  type SavedPromptPatch,
  type SavedPromptRecord,
} from "./store";

/** Attempts at one scheduler write while a member edits the same row. */
const SWAP_ATTEMPTS = 3;
const EPOCH = new Date(0);

/** What the scheduler runs on, injectable for tests. */
export interface SchedulerDeps {
  lease: LeaseStore;
  tenantIds: () => Promise<string[]>;
  storeFor: (tenantId: string) => PromptStore;
  run: (job: RunJob, signal: AbortSignal) => Promise<RunResult>;
  notify: (target: NoticeTarget, notice: ScheduleNotice) => Promise<void>;
  now?: () => Date;
  /** This instance's name on the lease. */
  holderId?: string;
  tickMs?: number;
}

/** The leader's loop over the tenants' due schedules. */
export interface PromptScheduler {
  /** Ticks every `tickMs` until stopped. */
  start(): void;
  /** Stops ticking, aborts the runs going without recording them, waits for them and gives the lease back. */
  stop(): Promise<void>;
  /** Takes or renews the lease, then, as leader, starts the due runs. */
  tick(): Promise<void>;
  /** Settles once every run started so far has ended and been recorded. */
  idle(): Promise<void>;
  /**
   * Aborts the runs going for `userId` in `tenantIds`, recording nothing and
   * telling no one, and settles once they ended: their creator is erased.
   */
  abortRunsOf(userId: string, tenantIds: readonly string[]): Promise<void>;
}

/** The abort reason of a run whose creator is being erased. */
const CREATOR_ERASED = "creator_erased";

/** A claimed occurrence: the row as claimed, and when it was due. */
export interface Claim {
  prompt: SavedPromptRecord;
  scheduledFor: Date;
  /** When the claim marked the run started. */
  startedAt: Date;
  /** The occurrence the schedule last ran for before this claim. */
  previousScheduledFor?: Date;
}

/** What `work` settles with, or nothing once its failure is logged. */
function orLogged<T>(work: Promise<T>, what: string): Promise<T | undefined> {
  return work.catch((error: unknown) => {
    Logging.Warn(`${PROMPTS_LOG_PREFIX} ${what}:`, error);
    return undefined;
  });
}

function isClaimable(
  prompt: SavedPromptRecord,
  now: Date,
): prompt is SavedPromptRecord & { schedule: StoredSchedule; nextRunAt: Date } {
  return (
    prompt.schedule !== null &&
    prompt.schedule.state === "active" &&
    prompt.nextRunAt !== null &&
    new Date(prompt.nextRunAt).getTime() <= now.getTime() &&
    !isRunLive(prompt.schedule, now)
  );
}

function tooSoonAfter(schedule: StoredSchedule, scheduledFor: Date): boolean {
  if (schedule.lastScheduledFor === undefined) return false;
  return (
    scheduledFor.getTime() <
    new Date(schedule.lastScheduledFor).getTime() + RUN_MIN_SPACING_MS
  );
}

/**
 * Claims a due schedule for one run, with a compare-and-swap that marks it
 * running and moves `nextRunAt` to its next occurrence after `now`: however
 * many occurrences were missed, one run catches up. A schedule whose run is
 * still live is not claimed; one due less than an hour after the occurrence
 * it last ran for only moves on.
 *
 * @returns The claim when this call won it
 */
export async function claimSchedule(
  store: PromptStore,
  prompt: SavedPromptRecord,
  now: Date,
): Promise<Claim | undefined> {
  if (!isClaimable(prompt, now)) return undefined;
  const scheduledFor = new Date(prompt.nextRunAt);
  const { schedule } = prompt;
  if (tooSoonAfter(schedule, scheduledFor)) {
    const earliest = new Date(
      new Date(schedule.lastScheduledFor ?? EPOCH).getTime() +
        RUN_MIN_SPACING_MS -
        1,
    );
    const after = earliest > now ? earliest : now;
    await store.swap(prompt._id, prompt.revision, {
      nextRunAt: nextRunAfter(schedule, after),
    });
    return undefined;
  }
  const claimed: SavedPromptPatch = {
    schedule: compactSchedule({
      ...schedule,
      runningSince: now,
      lastScheduledFor: scheduledFor,
    }),
    nextRunAt: nextRunAfter(schedule, now),
  };
  if (!(await store.swap(prompt._id, prompt.revision, claimed))) {
    return undefined;
  }
  return {
    prompt: { ...prompt, ...claimed },
    scheduledFor,
    startedAt: now,
    previousScheduledFor: schedule.lastScheduledFor,
  };
}

/**
 * Applies `change` to a prompt's schedule with a compare-and-swap, reading
 * the row again when a member wrote it meanwhile. A prompt deleted, or left
 * without a schedule, is left alone.
 *
 * @returns The row as it was before the change, when the change landed
 */
async function changeSchedule(
  store: PromptStore,
  promptId: string,
  change: (
    schedule: StoredSchedule,
  ) => { schedule: StoredSchedule; nextRunAt?: Date | null } | undefined,
): Promise<SavedPromptRecord | undefined> {
  for (let attempt = 0; attempt < SWAP_ATTEMPTS; attempt += 1) {
    const prompt = await store.get(promptId);
    if (prompt === undefined || prompt.schedule === null) return undefined;
    const changed = change(prompt.schedule);
    if (changed === undefined) return undefined;
    const patch: SavedPromptPatch = {
      schedule: compactSchedule(changed.schedule),
    };
    if (changed.nextRunAt !== undefined) patch.nextRunAt = changed.nextRunAt;
    if (await store.swap(promptId, prompt.revision, patch)) return prompt;
  }
  return undefined;
}

/**
 * Pauses an active schedule for `reason`; one already paused stays as it is.
 *
 * @returns The row as it was before, when this call paused it
 */
function pauseSchedule(
  store: PromptStore,
  promptId: string,
  reason: PausedReason,
): Promise<SavedPromptRecord | undefined> {
  return changeSchedule(store, promptId, (schedule) =>
    schedule.state === "paused"
      ? undefined
      : {
          schedule: { ...schedule, state: "paused", pausedReason: reason },
          nextRunAt: null,
        },
  );
}

function noticeOf(
  result: Exclude<RunResult, { kind: "creator_gone" }>,
): ScheduleNotice {
  if (result.kind === "paused") {
    return { kind: "paused", reason: result.reason };
  }
  return result.conversationId === undefined
    ? { kind: result.kind }
    : { kind: result.kind, conversationId: result.conversationId };
}

/**
 * Pauses the schedules of members removed from a tenant, and tells each of
 * them. Their runs would be refused anyway; pausing says why at once.
 */
export async function pauseRemovedMembers(
  store: PromptStore,
  tenantId: string,
  userIds: readonly string[],
  notify: SchedulerDeps["notify"],
  now: Date = new Date(),
): Promise<void> {
  for (const userId of userIds) {
    for (const prompt of await store.listByOwner(userId)) {
      if (prompt.schedule?.state !== "active") continue;
      const before = await pauseSchedule(store, prompt._id, "member_removed");
      if (before === undefined) continue;
      await notify(
        {
          creatorId: userId,
          tenantId,
          promptId: prompt._id,
          promptName: prompt.name,
          scheduledFor: before.nextRunAt ?? now,
        },
        { kind: "paused", reason: "member_removed" },
      );
    }
  }
}

/**
 * Takes the lease when it is free, lapsed or already this holder's, renewing
 * it for another `SCHEDULER_LEASE_TTL_MS`.
 *
 * @returns Whether `holderId` holds it now
 */
async function holdLease(
  lease: LeaseStore,
  holderId: string,
  at: Date,
): Promise<boolean> {
  const expiresAt = new Date(at.getTime() + SCHEDULER_LEASE_TTL_MS);
  const current = await lease.read();
  if (current === undefined) {
    return lease.create({
      revision: freshRevision(),
      holder: holderId,
      expiresAt,
    });
  }
  const isHeldByOther =
    current.holder !== null &&
    current.holder !== holderId &&
    new Date(current.expiresAt).getTime() > at.getTime();
  if (isHeldByOther) return false;
  return lease.swap(current.revision, { holder: holderId, expiresAt });
}

async function releaseLease(
  lease: LeaseStore,
  holderId: string,
): Promise<void> {
  const current = await lease.read();
  if (current?.holder !== holderId) return;
  await lease.swap(current.revision, { holder: null, expiresAt: EPOCH });
}

/** Clears a run's mark and stores how it ended, or the pause it asked for. */
async function recordRun(
  store: PromptStore,
  claim: Claim,
  startedAt: Date,
  result: Exclude<RunResult, { kind: "creator_gone" }>,
): Promise<void> {
  await changeSchedule(store, claim.prompt._id, (schedule) => {
    if (result.kind === "paused") {
      return {
        schedule: {
          ...schedule,
          runningSince: null,
          state: "paused",
          pausedReason: result.reason,
        },
        nextRunAt: null,
      };
    }
    return {
      schedule: {
        ...schedule,
        runningSince: null,
        lastRun: {
          at: startedAt,
          outcome: result.kind,
          conversationId: result.conversationId,
        },
      },
    };
  });
}

/**
 * Gives a run cut short by a stop its occurrence back: `nextRunAt` and
 * `lastScheduledFor` return to what they were before the claim, while the run's
 * mark stays, so the schedule is claimed again once the run counts as dead and
 * that claim catches the occurrence up.
 */
async function returnOccurrence(
  store: PromptStore,
  claim: Claim,
): Promise<void> {
  await changeSchedule(store, claim.prompt._id, (schedule) => {
    const isOwnRun =
      schedule.runningSince !== null &&
      schedule.runningSince !== undefined &&
      new Date(schedule.runningSince).getTime() === claim.startedAt.getTime();
    if (!isOwnRun || schedule.state !== "active") return undefined;
    return {
      schedule: {
        ...schedule,
        lastScheduledFor: claim.previousScheduledFor,
      },
      nextRunAt: claim.scheduledFor,
    };
  });
}

function jobOf(tenantId: string, claim: Claim): RunJob {
  return {
    tenantId,
    promptId: claim.prompt._id,
    promptName: claim.prompt.name,
    text: claim.prompt.text,
    creatorId: claim.prompt.ownerId,
  };
}

/**
 * Runs one claim to its end: the run, its record, then the creator's notice.
 * A run aborted by a stop records nothing and tells no one: its occurrence
 * goes back to the schedule. A run aborted because its creator is erased, or
 * whose creator no longer exists, tells no one either; the latter is paused.
 */
async function carryOut(
  deps: SchedulerDeps,
  store: PromptStore,
  job: RunJob,
  claim: Claim,
  signal: AbortSignal,
): Promise<void> {
  const result = await deps
    .run(job, signal)
    .catch((error: unknown): RunResult => {
      Logging.Warn(`${PROMPTS_LOG_PREFIX} a scheduled run failed:`, error);
      return { kind: "failed" };
    });
  if (signal.aborted && signal.reason === CREATOR_ERASED) return;
  if (signal.aborted) {
    await orLogged(
      returnOccurrence(store, claim),
      "could not return a stopped run's occurrence",
    );
    return;
  }
  if (result.kind === "creator_gone") {
    await orLogged(
      recordRun(store, claim, claim.startedAt, {
        kind: "paused",
        reason: "member_removed",
      }),
      "could not record a scheduled run",
    );
    return;
  }
  await orLogged(
    recordRun(store, claim, claim.startedAt, result),
    "could not record a scheduled run",
  );
  await deps.notify(
    {
      creatorId: job.creatorId,
      tenantId: job.tenantId,
      promptId: job.promptId,
      promptName: job.promptName,
      scheduledFor: claim.scheduledFor,
    },
    noticeOf(result),
  );
}

/** Claims the tenant's earliest due schedule that it can. */
async function claimEarliestDue(
  store: PromptStore,
  at: Date,
): Promise<Claim | undefined> {
  const due = (await store.listDue(at)).sort(
    (a, b) =>
      new Date(a.nextRunAt ?? EPOCH).getTime() -
      new Date(b.nextRunAt ?? EPOCH).getTime(),
  );
  for (const prompt of due) {
    const claim = await orLogged(
      claimSchedule(store, prompt, at),
      "could not claim a schedule",
    );
    if (claim !== undefined) return claim;
  }
  return undefined;
}

/**
 * The scheduler every instance runs: each tick it takes or renews the one
 * lease, and only its holder looks for due schedules, tenant by tenant. It
 * keeps at most one run going per tenant and `RUNS_IN_FLIGHT_MAX` across
 * them; what is left waits for the next tick.
 */
export function createPromptScheduler(deps: SchedulerDeps): PromptScheduler {
  const now = deps.now ?? (() => new Date());
  const holderId =
    deps.holderId ?? `${hostname()}:${process.pid}:${randomUUID()}`;
  const tickMs = deps.tickMs ?? SCHEDULER_TICK_MS;
  const runs = new Map<
    string,
    { done: Promise<void>; abort: AbortController; creatorId: string }
  >();
  let timer: NodeJS.Timeout | undefined;
  let ticking: Promise<void> | undefined;
  let tenantCursor = 0;
  let isStopped = false;

  async function startDue(tenantId: string): Promise<void> {
    const store = deps.storeFor(tenantId);
    const at = now();
    const claim = await claimEarliestDue(store, at);
    if (claim === undefined) return;
    const abort = new AbortController();
    const job = jobOf(tenantId, claim);
    const done = carryOut(deps, store, job, claim, abort.signal).finally(() =>
      runs.delete(tenantId),
    );
    runs.set(tenantId, { done, abort, creatorId: job.creatorId });
  }

  async function runTick(): Promise<void> {
    const isLeader = await orLogged(
      holdLease(deps.lease, holderId, now()),
      "could not hold the lease",
    );
    if (isLeader !== true) return;
    const tenantIds = await deps.tenantIds();
    const count = tenantIds.length;
    const start = count === 0 ? 0 : tenantCursor % count;
    tenantCursor = start + 1;
    for (let step = 0; step < count; step += 1) {
      if (isStopped || runs.size >= RUNS_IN_FLIGHT_MAX) return;
      const tenantId = tenantIds[(start + step) % count];
      if (runs.has(tenantId)) continue;
      await orLogged(
        startDue(tenantId),
        `could not start the due runs of ${tenantId}`,
      );
    }
  }

  async function idle(): Promise<void> {
    while (runs.size > 0) {
      await Promise.all([...runs.values()].map((run) => run.done));
    }
  }

  async function tick(): Promise<void> {
    if (isStopped) return;
    if (ticking !== undefined) return ticking;
    ticking = orLogged(runTick(), "a scheduler tick failed").finally(() => {
      ticking = undefined;
    });
    return ticking;
  }

  return {
    start() {
      if (timer !== undefined || isStopped) return;
      timer = setInterval(() => void tick(), tickMs);
      timer.unref();
      void tick();
    },
    async stop() {
      isStopped = true;
      clearInterval(timer);
      timer = undefined;
      await ticking;
      for (const run of runs.values()) run.abort.abort();
      await idle();
      await orLogged(
        releaseLease(deps.lease, holderId),
        "could not release the lease",
      );
    },
    tick,
    idle,
    async abortRunsOf(userId, tenantIds) {
      const erased = tenantIds.flatMap((tenantId) => {
        const run = runs.get(tenantId);
        return run !== undefined && run.creatorId === userId ? [run] : [];
      });
      for (const run of erased) run.abort.abort(CREATOR_ERASED);
      await Promise.all(erased.map((run) => run.done));
    },
  };
}
