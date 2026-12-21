const assert = require("node:assert/strict");
const { test } = require("node:test");
const { HTTPResult } = require("@antelopejs/interface-api");
const { z } = require("zod");
const {
  createPromptService,
  parsePromptBody,
} = require("../dist/prompts/service.js");
const { memberTimeZone } = require("../dist/prompts/time-zone.js");
const { memoryPromptStore } = require("./helpers/prompt-store.cjs");
const {
  PAGE_LOCALES,
  isTranslated,
  readLocale,
} = require("./helpers/page-locales.cjs");

const NOW = new Date("2026-01-15T10:17:00Z");
const ALICE = { userId: "alice", tenantId: "acme", timeZone: "Europe/Paris" };
const BOB = { userId: "bob", tenantId: "acme", timeZone: "UTC" };
const ErrorBodySchema = z.looseObject({
  code: z.string(),
  field: z.string().optional(),
  message: z.string(),
});

/** The service as the routes call it: each body parsed first. */
function setup() {
  const store = memoryPromptStore();
  const inner = createPromptService({
    storeFor: () => store,
    now: () => NOW,
  });
  const service = {
    ...inner,
    /**
     * @param {import("../dist/prompts/service.js").PromptOwner} owner
     * @param {unknown} body
     */
    create: (owner, body) => inner.create(owner, parsePromptBody(body)),
    /**
     * @param {import("../dist/prompts/service.js").PromptOwner} owner
     * @param {string} id
     * @param {unknown} body
     */
    update: (owner, id, body) => inner.update(owner, id, parsePromptBody(body)),
  };
  return { store, service };
}

/**
 * The refusal a call threw: its status and body.
 *
 * @param {() => Promise<unknown>} call
 */
async function refusalOf(call) {
  try {
    await call();
  } catch (error) {
    assert.ok(error instanceof HTTPResult, String(error));
    return {
      status: error.getStatus(),
      body: ErrorBodySchema.parse(
        JSON.parse(z.string().parse(error.getBody())),
      ),
    };
  }
  return assert.fail("the call was not refused");
}

void test("refuses an invalid body with a translated 400 naming the field at fault (fails a route that answers one generic error, or a key missing from a catalog)", async () => {
  const cases = [
    [{ name: "x".repeat(81), text: "t" }, "name"],
    [{ name: "   ", text: "t" }, "name"],
    [{ name: "n", text: "  " }, "text"],
    [{ name: "n", text: "x".repeat(20_001) }, "text"],
    [
      { name: "n", text: "t", schedule: { frequency: "hourly", minute: 60 } },
      "schedule",
    ],
    [
      {
        name: "n",
        text: "t",
        schedule: { frequency: "weekly", time: "09:00" },
      },
      "schedule",
    ],
    [
      { name: "n", text: "t", schedule: { frequency: "daily", time: "24:00" } },
      "schedule",
    ],
    ["not a prompt", "body"],
  ];
  const locales = PAGE_LOCALES.map(readLocale);
  for (const [body, field] of cases) {
    const refusal = await refusalOf(async () => parsePromptBody(body));
    assert.equal(refusal.status, 400, JSON.stringify(body));
    assert.equal(refusal.body.field, field, JSON.stringify(body));
    for (const locale of locales) {
      assert.ok(
        isTranslated(locale, refusal.body.message),
        refusal.body.message,
      );
    }
  }
});

void test("saves a trimmed name and a schedule in the member's zone, due at its next local occurrence (fails a service that stores the zone of the server or of UTC)", async () => {
  const { service } = setup();
  const saved = await service.create(ALICE, {
    name: "  Weekly sales  ",
    text: "Summarise last week's sales",
    schedule: { frequency: "daily", time: "09:00" },
  });
  assert.equal(saved.name, "Weekly sales");
  assert.deepEqual(saved.schedule, {
    frequency: "daily",
    time: "09:00",
    timeZone: "Europe/Paris",
    state: "active",
    nextRunAt: "2026-01-16T08:00:00.000Z",
  });
});

void test("answers 409 duplicate_name on a member's second prompt of a name, while another member may use it (fails a uniqueness check across the tenant, or none)", async () => {
  const { service } = setup();
  await service.create(ALICE, { name: "Sales", text: "a" });
  const refusal = await refusalOf(() =>
    service.create(ALICE, { name: "Sales", text: "b" }),
  );
  assert.equal(refusal.status, 409);
  assert.equal(refusal.body.code, "duplicate_name");
  await service.create(BOB, { name: "Sales", text: "c" });
  const other = await service.create(ALICE, { name: "Stock", text: "d" });
  const renamed = await refusalOf(() =>
    service.update(ALICE, other._id, { name: "Sales", text: "d" }),
  );
  assert.equal(renamed.body.code, "duplicate_name");
});

void test("answers 422 schedule_limit on a member's eleventh schedule, yet saves an eleventh prompt without one (fails a limit on prompts rather than schedules, or no limit)", async () => {
  const { service } = setup();
  const hourly = { frequency: "hourly", minute: 0 };
  for (let index = 0; index < 10; index += 1) {
    await service.create(ALICE, {
      name: `p${index}`,
      text: "t",
      schedule: hourly,
    });
  }
  const refusal = await refusalOf(() =>
    service.create(ALICE, { name: "p10", text: "t", schedule: hourly }),
  );
  assert.equal(refusal.status, 422);
  assert.equal(refusal.body.code, "schedule_limit");
  const plain = await service.create(ALICE, { name: "p10", text: "t" });
  const added = await refusalOf(() =>
    service.update(ALICE, plain._id, {
      name: "p10",
      text: "t",
      schedule: hourly,
    }),
  );
  assert.equal(added.body.code, "schedule_limit");
  await service.create(BOB, { name: "b", text: "t", schedule: hourly });
});

void test("answers 404 for another member's prompt on every write, and lists only the member's own (fails a service that scopes by tenant alone)", async () => {
  const { service, store } = setup();
  const mine = await service.create(ALICE, {
    name: "Mine",
    text: "t",
    schedule: { frequency: "hourly", minute: 5 },
  });
  const calls = [
    () => service.update(BOB, mine._id, { name: "x", text: "y" }),
    () => service.remove(BOB, mine._id),
    () => service.pause(BOB, mine._id),
    () => service.resume(BOB, mine._id),
  ];
  for (const call of calls) {
    assert.equal((await refusalOf(call)).status, 404);
  }
  assert.equal(store.rows.get(mine._id)?.name, "Mine");
  assert.deepEqual(await service.list(BOB), { results: [], total: 0 });
});

void test("lists a member's prompts in name order, filtered by the search on name or text (fails an unsorted or unfiltered list)", async () => {
  const { service } = setup();
  await service.create(ALICE, { name: "Zebra", text: "stock levels" });
  await service.create(ALICE, { name: "apple", text: "sales" });
  await service.create(ALICE, { name: "Mango", text: "Stock alerts" });
  const all = await service.list(ALICE);
  assert.deepEqual(
    all.results.map((prompt) => prompt.name),
    ["apple", "Mango", "Zebra"],
  );
  const stock = await service.list(ALICE, "STOCK");
  assert.deepEqual(
    stock.results.map((prompt) => prompt.name),
    ["Mango", "Zebra"],
  );
  assert.equal(stock.total, 2);
});

void test("keeps a schedule an update leaves out, and removes it on null (fails an update that drops the schedule whenever the body omits it)", async () => {
  const { service } = setup();
  const saved = await service.create(ALICE, {
    name: "Sales",
    text: "t",
    schedule: { frequency: "hourly", minute: 45 },
  });
  const renamed = await service.update(ALICE, saved._id, {
    name: "Sales report",
    text: "t2",
  });
  assert.equal(renamed.schedule?.minute, 45);
  const cleared = await service.update(ALICE, saved._id, {
    name: "Sales report",
    text: "t2",
    schedule: null,
  });
  assert.equal(cleared.schedule, undefined);
});

void test("pauses a schedule by hand with no next run, and resumes it from now (fails a resume that replays the occurrences missed while paused)", async () => {
  const { service, store } = setup();
  const saved = await service.create(ALICE, {
    name: "Sales",
    text: "t",
    schedule: { frequency: "hourly", minute: 45 },
  });
  const paused = await service.pause(ALICE, saved._id);
  assert.equal(paused.schedule?.state, "paused");
  assert.equal(paused.schedule?.pausedReason, "member");
  assert.equal(paused.schedule?.nextRunAt, null);
  assert.equal(store.rows.get(saved._id)?.nextRunAt, null);
  const resumed = await service.resume(ALICE, saved._id);
  assert.equal(resumed.schedule?.state, "active");
  assert.equal(resumed.schedule?.pausedReason, undefined);
  assert.equal(resumed.schedule?.nextRunAt, "2026-01-15T10:45:00.000Z");
  const unscheduled = await service.create(ALICE, { name: "Plain", text: "t" });
  assert.equal(
    (await refusalOf(() => service.pause(ALICE, unscheduled._id))).status,
    400,
  );
});

void test("reads a schedule's zone from the profile, else the dms-time-zone cookie, else UTC, skipping a zone Intl does not know (fails a lookup that trusts the cookie over the profile)", () => {
  const cookie = "theme=dark; dms-time-zone=America%2FNew_York";
  assert.equal(
    memberTimeZone({ timeZone: "Asia/Tokyo" }, cookie),
    "Asia/Tokyo",
  );
  assert.equal(memberTimeZone({ timeZone: null }, cookie), "America/New_York");
  assert.equal(
    memberTimeZone({ timeZone: "Nowhere/Land" }, cookie),
    "America/New_York",
  );
  assert.equal(memberTimeZone({}, "dms-time-zone=Bad%2FZone"), "UTC");
  assert.equal(memberTimeZone({}, undefined), "UTC");
});
