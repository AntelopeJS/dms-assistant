const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  claimSchedule,
  createPromptScheduler,
  pauseRemovedMembers,
} = require("../dist/prompts/scheduler.js");
const { noticeKey } = require("../dist/prompts/notifications.js");
const {
  memoryLeaseStore,
  memoryPromptStore,
} = require("./helpers/prompt-store.cjs");

const MINUTE_MS = 60_000;
const NOW = new Date("2026-01-15T10:17:00Z");

/**
 * @typedef {import("../dist/prompts/store.js").SavedPromptRecord} SavedPromptRecord
 * @typedef {import("../dist/prompts/run.js").RunJob} RunJob
 * @typedef {import("../dist/prompts/run.js").RunResult} RunResult
 */

/**
 * A due hourly prompt of `ownerId`, as the scheduler finds it.
 *
 * @param {string} id
 * @param {Partial<SavedPromptRecord> & { runningSince?: Date | null }} [overrides]
 * @returns {SavedPromptRecord}
 */
function duePrompt(id, { runningSince = null, ...overrides } = {}) {
  return {
    _id: id,
    revision: `rev-${id}`,
    ownerId: "alice",
    name: `Prompt ${id}`,
    text: `Text of ${id}`,
    schedule: {
      frequency: "hourly",
      minute: 0,
      timeZone: "UTC",
      state: "active",
      runningSince,
    },
    nextRunAt: new Date("2026-01-15T10:00:00Z"),
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/**
 * Runs that end when the test says so, recorded as they start.
 */
function controlledRuns() {
  /** @type {Array<{ job: RunJob, signal: AbortSignal, end: (result: RunResult) => void }>} */
  const started = [];
  return {
    started,
    /**
     * @param {RunJob} job
     * @param {AbortSignal} signal
     * @returns {Promise<RunResult>}
     */
    run: (job, signal) =>
      new Promise((resolve) => {
        started.push({ job, signal, end: resolve });
        signal.addEventListener("abort", () => resolve({ kind: "failed" }));
      }),
  };
}

/**
 * @param {{
 *   stores: Record<string, ReturnType<typeof memoryPromptStore>>,
 *   lease?: ReturnType<typeof memoryLeaseStore>,
 *   runs: ReturnType<typeof controlledRuns>,
 *   clock?: { now: Date },
 *   holderId?: string,
 * }} options
 */
function schedulerOn({
  stores,
  lease = memoryLeaseStore(),
  runs,
  clock = { now: NOW },
  holderId = "one",
}) {
  /** @type {Array<{ target: import("../dist/prompts/notifications.js").NoticeTarget, notice: import("../dist/prompts/notifications.js").ScheduleNotice }>} */
  const notices = [];
  const scheduler = createPromptScheduler({
    lease,
    tenantIds: async () => Object.keys(stores),
    storeFor: (tenantId) => stores[tenantId],
    run: runs.run,
    notify: async (target, notice) => {
      notices.push({ target, notice });
    },
    now: () => clock.now,
    holderId,
  });
  return { scheduler, notices, lease };
}

void test("lets only the lease holder run a due schedule, until its lease lapses (fails a scheduler where every instance claims runs)", async () => {
  const store = memoryPromptStore();
  await store.insert(duePrompt("p1"));
  const lease = memoryLeaseStore();
  const clock = { now: NOW };
  const firstRuns = controlledRuns();
  const secondRuns = controlledRuns();
  const first = schedulerOn({
    stores: { acme: store },
    lease,
    runs: firstRuns,
    clock,
    holderId: "one",
  });
  const second = schedulerOn({
    stores: { acme: store },
    lease,
    runs: secondRuns,
    clock,
    holderId: "two",
  });
  await second.scheduler.tick();
  await first.scheduler.tick();
  assert.equal(lease.row?.holder, "two");
  assert.equal(firstRuns.started.length, 0);
  assert.equal(secondRuns.started.length, 1);
  clock.now = new Date(NOW.getTime() + 2 * MINUTE_MS);
  await first.scheduler.tick();
  assert.equal(lease.row?.holder, "one");
  secondRuns.started[0].end({ kind: "completed", conversationId: "c-1" });
  await second.scheduler.idle();
});

void test("claims one occurrence once when two leaders race on the same row (fails a claim that writes without comparing the revision)", async () => {
  const store = memoryPromptStore();
  const prompt = duePrompt("p1");
  await store.insert(prompt);
  const claims = await Promise.all([
    claimSchedule(store, prompt, NOW),
    claimSchedule(store, prompt, NOW),
  ]);
  assert.equal(claims.filter((claim) => claim !== undefined).length, 1);
});

void test("catches up once after downtime, then moves to the next occurrence after now (fails a scheduler that replays every missed occurrence)", async () => {
  const store = memoryPromptStore();
  await store.insert(
    duePrompt("p1", { nextRunAt: new Date("2026-01-13T10:00:00Z") }),
  );
  const runs = controlledRuns();
  const { scheduler, notices } = schedulerOn({ stores: { acme: store }, runs });
  await scheduler.tick();
  assert.equal(runs.started.length, 1);
  assert.equal(
    new Date(store.rows.get("p1")?.nextRunAt ?? 0).toISOString(),
    "2026-01-15T11:00:00.000Z",
  );
  await scheduler.tick();
  assert.equal(runs.started.length, 1);
  runs.started[0].end({ kind: "completed", conversationId: "c-1" });
  await scheduler.idle();
  const schedule = store.rows.get("p1")?.schedule;
  assert.equal(schedule?.runningSince, null);
  assert.deepEqual(schedule?.lastRun, {
    at: NOW,
    outcome: "completed",
    conversationId: "c-1",
  });
  assert.deepEqual(
    notices.map((entry) => entry.notice),
    [{ kind: "completed", conversationId: "c-1" }],
  );
  assert.equal(
    noticeKey(notices[0].target, notices[0].notice),
    "dms-assistant:prompt-run:p1:completed:2026-01-13T10:00:00.000Z",
  );
});

void test("skips a schedule whose run is still live, and claims it again once that run is 30 minutes old (fails a scheduler that overlaps runs, or one that waits forever on a dead instance's run)", async () => {
  const store = memoryPromptStore();
  await store.insert(
    duePrompt("live", {
      runningSince: new Date(NOW.getTime() - 29 * MINUTE_MS),
    }),
  );
  const runs = controlledRuns();
  const { scheduler } = schedulerOn({ stores: { acme: store }, runs });
  await scheduler.tick();
  assert.equal(runs.started.length, 0);
  const other = memoryPromptStore();
  await other.insert(
    duePrompt("dead", {
      runningSince: new Date(NOW.getTime() - 31 * MINUTE_MS),
    }),
  );
  const deadRuns = controlledRuns();
  const second = schedulerOn({ stores: { acme: other }, runs: deadRuns });
  await second.scheduler.tick();
  assert.deepEqual(
    deadRuns.started.map((run) => run.job.promptId),
    ["dead"],
  );
  deadRuns.started[0].end({ kind: "completed" });
  await second.scheduler.idle();
});

void test("runs one schedule at a time per tenant and three at once overall, leaving the rest for the next tick (fails a scheduler that starts every due run)", async () => {
  /** @type {Record<string, ReturnType<typeof memoryPromptStore>>} */
  const stores = {};
  for (const tenant of ["t1", "t2", "t3", "t4"]) {
    stores[tenant] = memoryPromptStore();
    await stores[tenant].insert(duePrompt(`${tenant}-a`));
    await stores[tenant].insert(duePrompt(`${tenant}-b`, { name: "other" }));
  }
  const runs = controlledRuns();
  const { scheduler } = schedulerOn({ stores, runs });
  await scheduler.tick();
  assert.equal(runs.started.length, 3);
  assert.equal(new Set(runs.started.map((run) => run.job.tenantId)).size, 3);
  await scheduler.tick();
  assert.equal(runs.started.length, 3);
  for (const run of runs.started) run.end({ kind: "completed" });
  await scheduler.idle();
  await scheduler.tick();
  assert.equal(runs.started.length, 6);
  for (const run of runs.started.slice(3)) run.end({ kind: "completed" });
  await scheduler.idle();
});

void test("pauses a schedule whose creator lost the permission, and tells them (fails a scheduler that keeps an unrunnable schedule active)", async () => {
  const store = memoryPromptStore();
  await store.insert(duePrompt("p1"));
  const runs = controlledRuns();
  const { scheduler, notices } = schedulerOn({ stores: { acme: store }, runs });
  await scheduler.tick();
  runs.started[0].end({ kind: "paused", reason: "permission_lost" });
  await scheduler.idle();
  const row = store.rows.get("p1");
  assert.equal(row?.schedule?.state, "paused");
  assert.equal(row?.schedule?.pausedReason, "permission_lost");
  assert.equal(row?.nextRunAt, null);
  assert.deepEqual(
    notices.map((entry) => entry.notice),
    [{ kind: "paused", reason: "permission_lost" }],
  );
  assert.equal(notices[0].target.creatorId, "alice");
});

void test("aborts the runs going when stopped without recording or notifying them, gives the lease back, and runs the stopped occurrence once after the dead-run limit (fails a stop that records the run as failed, notifies the creator, or loses the occurrence)", async () => {
  const store = memoryPromptStore();
  await store.insert(duePrompt("p1"));
  const runs = controlledRuns();
  const clock = { now: NOW };
  const { scheduler, lease, notices } = schedulerOn({
    stores: { acme: store },
    runs,
    clock,
  });
  await scheduler.tick();
  assert.equal(lease.row?.holder, "one");
  await scheduler.stop();
  assert.equal(runs.started[0].signal.aborted, true);
  const stopped = store.rows.get("p1");
  assert.deepEqual(stopped?.schedule?.runningSince, NOW);
  assert.equal(stopped?.schedule?.lastRun, undefined);
  assert.equal(stopped?.schedule?.lastScheduledFor, undefined);
  assert.equal(
    new Date(stopped?.nextRunAt ?? 0).toISOString(),
    "2026-01-15T10:00:00.000Z",
  );
  assert.deepEqual(notices, []);
  assert.equal(lease.row?.holder, null);
  await scheduler.tick();
  assert.equal(runs.started.length, 1);
  clock.now = new Date(NOW.getTime() + 31 * MINUTE_MS);
  const restartedRuns = controlledRuns();
  const restarted = schedulerOn({
    stores: { acme: store },
    lease,
    runs: restartedRuns,
    clock,
  });
  await restarted.scheduler.tick();
  await restarted.scheduler.tick();
  assert.equal(restartedRuns.started.length, 1);
  restartedRuns.started[0].end({ kind: "completed" });
  await restarted.scheduler.idle();
  assert.equal(
    restarted.notices[0].target.scheduledFor.toISOString(),
    "2026-01-15T10:00:00.000Z",
  );
  assert.equal(
    new Date(store.rows.get("p1")?.nextRunAt ?? 0).toISOString(),
    "2026-01-15T11:00:00.000Z",
  );
});

void test("keys a pause notice and a run notice about the same occurrence apart (fails a notice key without the notice's kind, which lets one dedupe the other)", () => {
  const target = {
    creatorId: "alice",
    tenantId: "acme",
    promptId: "p1",
    promptName: "Prompt p1",
    scheduledFor: new Date("2026-01-15T10:00:00Z"),
  };
  assert.notEqual(
    noticeKey(target, { kind: "failed" }),
    noticeKey(target, { kind: "paused", reason: "permission_lost" }),
  );
  assert.equal(
    noticeKey(target, { kind: "completed", conversationId: "c-1" }),
    noticeKey(target, { kind: "completed", conversationId: "c-2" }),
  );
});

void test("pauses only the removed members' active schedules, each once (fails a hook that pauses the whole tenant, or notifies again for a paused one)", async () => {
  const store = memoryPromptStore();
  await store.insert(duePrompt("a1"));
  await store.insert(duePrompt("b1", { ownerId: "bob" }));
  const paused = duePrompt("a2", { name: "already" });
  if (paused.schedule) paused.schedule.state = "paused";
  await store.insert(paused);
  /** @type {unknown[]} */
  const notices = [];
  await pauseRemovedMembers(
    store,
    "acme",
    ["alice"],
    async (_target, notice) => {
      notices.push(notice);
    },
  );
  assert.equal(store.rows.get("a1")?.schedule?.pausedReason, "member_removed");
  assert.equal(store.rows.get("a1")?.nextRunAt, null);
  assert.equal(store.rows.get("b1")?.schedule?.state, "active");
  assert.deepEqual(notices, [{ kind: "paused", reason: "member_removed" }]);
});

void test("aborts only the erased creator's runs in the named tenants, recording and telling nothing, and settles once they ended (fails an abort that stops other members' runs, returns the occurrence or notifies the erased creator)", async () => {
  const acme = memoryPromptStore();
  const globex = memoryPromptStore();
  const initech = memoryPromptStore();
  await acme.insert(duePrompt("a1"));
  await globex.insert(duePrompt("g1", { ownerId: "bob" }));
  await initech.insert(duePrompt("i1"));
  const runs = controlledRuns();
  const { scheduler, notices } = schedulerOn({
    stores: { acme, globex, initech },
    runs,
  });
  await scheduler.tick();
  assert.equal(runs.started.length, 3);
  const claimed = await acme.get("a1");
  await scheduler.abortRunsOf("alice", ["acme", "globex"]);
  const aborted = runs.started.filter(({ signal }) => signal.aborted);
  assert.deepEqual(
    aborted.map(({ job }) => job.promptId),
    ["a1"],
  );
  assert.deepEqual(await acme.get("a1"), claimed);
  assert.deepEqual(notices, []);
  for (const run of runs.started) run.end({ kind: "completed" });
  await scheduler.idle();
});

void test("pauses a schedule whose creator's account no longer exists without telling them (fails a scheduler that notifies a deleted user, which writes a notification naming them)", async () => {
  const store = memoryPromptStore();
  await store.insert(duePrompt("p1"));
  const runs = controlledRuns();
  const { scheduler, notices } = schedulerOn({ stores: { acme: store }, runs });
  await scheduler.tick();
  runs.started[0].end({ kind: "creator_gone" });
  await scheduler.idle();
  const row = store.rows.get("p1");
  assert.equal(row?.schedule?.state, "paused");
  assert.equal(row?.schedule?.runningSince, null);
  assert.deepEqual(notices, []);
});
