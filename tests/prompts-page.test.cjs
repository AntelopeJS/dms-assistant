const assert = require("node:assert/strict");
const { test } = require("node:test");
const { HTTPResult } = require("@antelopejs/interface-api");
const { z } = require("zod");
const { createPromptService } = require("../dist/prompts/service.js");
const { createPromptsPageData } = require("../dist/pages/prompts/routes.js");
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
const I18N_KEY = /\$dms_assistant\.[A-Za-z0-9_.-]+/g;

function setup() {
  const store = memoryPromptStore();
  const service = createPromptService({
    storeFor: () => store,
    now: () => NOW,
  });
  return { store, service, page: createPromptsPageData(service) };
}

/** @param {() => Promise<unknown>} call */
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

const TextSchema = z.string();
const ContainerSchema = z.union([
  z.array(z.unknown()),
  z.record(z.string(), z.unknown()),
]);

/**
 * @param {unknown} value - A row, a refusal, or a node of either.
 * @param {Set<string>} keys - Receives each `$dms_assistant` key found.
 */
function collectKeys(value, keys) {
  const text = TextSchema.safeParse(value);
  if (text.success) {
    for (const match of text.data.matchAll(I18N_KEY)) keys.add(match[0]);
    return;
  }
  const container = ContainerSchema.safeParse(value);
  if (container.success) {
    for (const entry of Object.values(container.data)) collectKeys(entry, keys);
  }
}

void test("creates a prompt from the page's form, its schedule spread into fields, and lists it as a flat row (fails a form whose frequency or weekday never reaches the service)", async () => {
  const { page } = setup();
  await page.create(ALICE, {
    name: "Weekly sales",
    text: "Sum up\n  the week's   sales",
    frequency: "weekly",
    time: "09:00",
    weekday: "1",
    timeZone: "Pacific/Auckland",
  });
  await page.create(ALICE, {
    name: "Ad hoc",
    text: "Count orders",
    frequency: "none",
  });
  const { results, total } = await page.list(ALICE);
  assert.equal(total, 2);
  const [adHoc, weekly] = results;
  assert.equal(adHoc.schedule, null);
  assert.equal(adHoc.state, null);
  assert.equal(adHoc.nextRunAt, null);
  assert.equal(weekly.excerpt, "Sum up the week's sales");
  assert.deepEqual(weekly.schedule, {
    key: "$dms_assistant.prompts.schedule.weekly",
    params: {
      weekday: { key: "$dms_assistant.prompts.weekdays.1" },
      time: "09:00",
      zone: "Europe/Paris",
    },
  });
  assert.equal(weekly.state, "active");
  assert.equal(weekly.nextRunAt, "2026-01-19T08:00:00.000Z");
});

void test("opens the edit form on the member's own prompt only, and the create form in their zone (fails a form that shows another member's prompt)", async () => {
  const { page } = setup();
  const created = await page.create(ALICE, {
    name: "Hourly",
    text: "Check stock",
    frequency: "hourly",
    minute: 5,
  });
  assert.deepEqual(await page.values(ALICE, created._id), {
    name: "Hourly",
    text: "Check stock",
    frequency: "hourly",
    minute: 5,
    time: "09:00",
    weekday: "1",
    timeZone: "Europe/Paris",
  });
  assert.equal(page.draft(BOB).timeZone, "UTC");
  assert.equal(page.draft(BOB).frequency, "none");
  const refused = await refusalOf(() => page.values(BOB, created._id));
  assert.equal(refused.status, 404);
});

void test("keeps the schedule when an edit changes the name alone, and removes it when the form says Not scheduled (fails an edit that resets a paused schedule)", async () => {
  const { page, service } = setup();
  const created = await page.create(ALICE, {
    name: "Daily",
    text: "Daily report",
    frequency: "daily",
    time: "08:30",
  });
  await service.pause(ALICE, created._id);
  const renamed = await page.update(ALICE, created._id, { name: "Morning" });
  assert.equal(renamed.name, "Morning");
  assert.equal(renamed.schedule?.state, "paused");
  assert.equal(renamed.schedule?.pausedReason, "member");
  const unscheduled = await page.update(ALICE, created._id, {
    frequency: "none",
  });
  assert.equal(unscheduled.schedule, undefined);
});

void test("names the form field at fault in a refused schedule, and the service's own refusals pass through (fails a form error that cannot land on its field)", async () => {
  const { page } = setup();
  const cases = [
    [{ name: "n", text: "t", frequency: "monthly" }, "frequency"],
    [{ name: "n", text: "t", frequency: "hourly", minute: 60 }, "minute"],
    [{ name: "n", text: "t", frequency: "hourly", minute: "" }, "minute"],
    [{ name: "n", text: "t", frequency: "daily", time: "25:00" }, "time"],
    [
      {
        name: "n",
        text: "t",
        frequency: "weekly",
        time: "09:00",
        weekday: "8",
      },
      "weekday",
    ],
    [{ name: "", text: "t", frequency: "none" }, "name"],
  ];
  for (const [body, field] of cases) {
    const refused = await refusalOf(() => page.create(ALICE, body));
    assert.equal(refused.status, 400, JSON.stringify(body));
    assert.equal(refused.body.field, field, JSON.stringify(body));
  }
  await page.create(ALICE, { name: "Twice", text: "t" });
  const duplicate = await refusalOf(() =>
    page.create(ALICE, { name: "Twice", text: "t" }),
  );
  assert.deepEqual([duplicate.status, duplicate.body.field], [409, "name"]);
});

void test("translates every key the rows and the refusals carry, in English and French (fails a summary, reason or outcome missing from a catalog)", async () => {
  const { page, service, store } = setup();
  const hourly = await page.create(ALICE, {
    name: "H",
    text: "t",
    frequency: "hourly",
    minute: 0,
  });
  await page.create(ALICE, {
    name: "D",
    text: "t",
    frequency: "daily",
    time: "07:00",
  });
  for (const weekday of ["1", "2", "3", "4", "5", "6", "7"]) {
    await page.create(ALICE, {
      name: `W${weekday}`,
      text: "t",
      frequency: "weekly",
      time: "07:00",
      weekday,
    });
  }
  await service.pause(ALICE, hourly._id);
  const row = store.rows.get(hourly._id);
  assert.ok(row?.schedule);
  for (const [reason, outcome] of [
    ["permission_lost", "failed"],
    ["member_removed", "completed"],
  ]) {
    row.schedule = {
      ...row.schedule,
      pausedReason: reason,
      lastRun: { at: NOW, conversationId: "c1", outcome },
    };
    store.rows.set(hourly._id, row);
    /** @type {Set<string>} */
    const keys = new Set();
    collectKeys(await page.list(ALICE), keys);
    collectKeys(
      (
        await refusalOf(() =>
          page.create(ALICE, { name: "n", text: "t", frequency: "x" }),
        )
      ).body,
      keys,
    );
    for (const file of PAGE_LOCALES) {
      const locale = readLocale(file);
      const missing = [...keys].filter((key) => !isTranslated(locale, key));
      assert.deepEqual(missing, [], file);
    }
  }
  const listed = await page.list(ALICE, "W3");
  assert.deepEqual(
    listed.results.map((result) => result.name),
    ["W3"],
  );
});
