const assert = require("node:assert/strict");
const { test } = require("node:test");
const { isTimeZone, nextOccurrence } = require("../dist/prompts/schedule.js");

const PARIS = "Europe/Paris";

/**
 * Every occurrence in [from, to), following the schedule from `from`.
 *
 * @param {import("../dist/prompts/schedule.js").ScheduleSpec} spec
 * @param {string} from
 * @param {string} to
 * @returns {string[]}
 */
function occurrencesBetween(spec, from, to) {
  const end = new Date(to).getTime();
  /** @type {string[]} */
  const found = [];
  let cursor = new Date(new Date(from).getTime() - 1);
  for (;;) {
    cursor = nextOccurrence(spec, cursor);
    if (cursor.getTime() >= end) return found;
    found.push(cursor.toISOString());
  }
}

void test("runs hourly at the minute past each local hour, strictly after the time given (fails an implementation that answers the time it was given, which would run a schedule twice)", () => {
  const spec = { frequency: "hourly", minute: 30, timeZone: PARIS };
  assert.equal(
    nextOccurrence(spec, new Date("2026-01-15T10:17:00Z")).toISOString(),
    "2026-01-15T10:30:00.000Z",
  );
  assert.equal(
    nextOccurrence(spec, new Date("2026-01-15T10:30:00Z")).toISOString(),
    "2026-01-15T11:30:00.000Z",
  );
});

void test("follows a zone's own minutes, so an hourly run on the hour in Kolkata falls at half past in UTC (fails an implementation that reads the minute in UTC)", () => {
  const spec = { frequency: "hourly", minute: 0, timeZone: "Asia/Kolkata" };
  assert.equal(
    nextOccurrence(spec, new Date("2026-01-15T10:05:00Z")).toISOString(),
    "2026-01-15T10:30:00.000Z",
  );
});

void test("counts 23 hourly runs on the day the clocks spring forward and 25 on the day they fall back (fails an implementation that steps by an hour of UTC from a local time, or skips the repeated hour)", () => {
  const spec = { frequency: "hourly", minute: 30, timeZone: PARIS };
  assert.equal(
    occurrencesBetween(spec, "2026-03-28T23:00:00Z", "2026-03-29T22:00:00Z")
      .length,
    23,
  );
  assert.equal(
    occurrencesBetween(spec, "2026-10-24T22:00:00Z", "2026-10-25T23:00:00Z")
      .length,
    25,
  );
});

void test("runs a daily time that does not exist at the first valid minute after it (fails an implementation that skips the day or runs an hour early)", () => {
  const spec = { frequency: "daily", time: "02:30", timeZone: PARIS };
  assert.equal(
    nextOccurrence(spec, new Date("2026-03-28T12:00:00Z")).toISOString(),
    "2026-03-29T01:00:00.000Z",
  );
  const newYork = {
    frequency: "daily",
    time: "02:30",
    timeZone: "America/New_York",
  };
  assert.equal(
    nextOccurrence(newYork, new Date("2026-03-07T12:00:00Z")).toISOString(),
    "2026-03-08T07:00:00.000Z",
  );
});

void test("runs a daily time that occurs twice once, at the first (fails an implementation that runs at the second, or at both)", () => {
  const spec = { frequency: "daily", time: "02:30", timeZone: PARIS };
  assert.deepEqual(
    occurrencesBetween(spec, "2026-10-24T12:00:00Z", "2026-10-26T12:00:00Z"),
    ["2026-10-25T00:30:00.000Z", "2026-10-26T01:30:00.000Z"],
  );
});

void test("runs weekly on the local weekday, Monday 1 to Sunday 7 (fails an implementation that reads the weekday in UTC or counts from Sunday)", () => {
  const tokyo = {
    frequency: "weekly",
    time: "09:00",
    weekday: 1,
    timeZone: "Asia/Tokyo",
  };
  assert.equal(
    nextOccurrence(tokyo, new Date("2026-01-14T12:00:00Z")).toISOString(),
    "2026-01-19T00:00:00.000Z",
  );
  const sunday = {
    frequency: "weekly",
    time: "23:30",
    weekday: 7,
    timeZone: "America/Los_Angeles",
  };
  assert.equal(
    nextOccurrence(sunday, new Date("2026-01-14T12:00:00Z")).toISOString(),
    "2026-01-19T07:30:00.000Z",
  );
});

void test("refuses a spec missing the field its frequency needs (fails an implementation that defaults it silently)", () => {
  assert.throws(
    () => nextOccurrence({ frequency: "hourly", timeZone: PARIS }, new Date()),
    RangeError,
  );
  assert.throws(
    () =>
      nextOccurrence(
        { frequency: "weekly", time: "09:00", timeZone: PARIS },
        new Date(),
      ),
    RangeError,
  );
});

void test("knows the zones Intl knows, and no other (fails a check that accepts any string)", () => {
  assert.equal(isTimeZone("Europe/Paris"), true);
  assert.equal(isTimeZone("UTC"), true);
  assert.equal(isTimeZone("Mars/Olympus_Mons"), false);
});
