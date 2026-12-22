import type { ScheduleFrequency } from "../constants/prompts";

const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
const MS_PER_DAY = 24 * MINUTES_PER_HOUR * MS_PER_MINUTE;
/** Wall-clock minutes an hourly search scans: an hour, and a DST jump on top. */
const HOURLY_SCAN_MINUTES = 3 * MINUTES_PER_HOUR;
/** Local days a daily or weekly search looks ahead: a week, and a DST day on each side. */
const DAILY_SCAN_DAYS = 9;
/** How far around a local time its two possible offsets are read. */
const OFFSET_PROBE_MS = MS_PER_DAY;
const SUNDAY = 0;
const ISO_SUNDAY = 7;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** When a schedule runs: its preset, read in `timeZone`. */
export interface ScheduleSpec {
  frequency: ScheduleFrequency;
  /** Hourly: the minute past each hour. */
  minute?: number;
  /** Daily and weekly: the local time, `HH:MM`. */
  time?: string;
  /** Weekly: 1 (Monday) to 7 (Sunday). */
  weekday?: number;
  /** An IANA zone. */
  timeZone: string;
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterOf(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Whether `timeZone` is a zone `Intl` knows. */
export function isTimeZone(timeZone: string): boolean {
  try {
    formatterOf(timeZone);
    return true;
  } catch {
    return false;
  }
}

function wallClockAt(instantMs: number, timeZone: string): WallClock {
  const parts = formatterOf(timeZone).formatToParts(new Date(instantMs));
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((entry) => entry.type === type)?.value);
  return {
    year: part("year"),
    month: part("month"),
    day: part("day"),
    hour: part("hour"),
    minute: part("minute"),
  };
}

function asUtcMs(clock: WallClock): number {
  return Date.UTC(
    clock.year,
    clock.month - 1,
    clock.day,
    clock.hour,
    clock.minute,
  );
}

function floorToMinute(instantMs: number): number {
  return Math.floor(instantMs / MS_PER_MINUTE) * MS_PER_MINUTE;
}

/** The zone's offset from UTC at an instant, in milliseconds. */
function offsetAt(instantMs: number, timeZone: string): number {
  return asUtcMs(wallClockAt(instantMs, timeZone)) - floorToMinute(instantMs);
}

function sameWallClock(a: WallClock, b: WallClock): boolean {
  return asUtcMs(a) === asUtcMs(b);
}

/**
 * The first instant whose offset is `laterOffset`, between `fromMs`, still
 * under the earlier offset, and `toMs`, under the later one.
 */
function transitionBetween(
  fromMs: number,
  toMs: number,
  laterOffset: number,
  timeZone: string,
): number {
  let low = floorToMinute(fromMs);
  let high = floorToMinute(toMs);
  while (high - low > MS_PER_MINUTE) {
    const middle = floorToMinute(low + (high - low) / 2);
    if (offsetAt(middle, timeZone) === laterOffset) high = middle;
    else low = middle;
  }
  return high;
}

/**
 * The instant a local time stands for in `timeZone`: the first of two when
 * the clocks fall back, the first valid minute after it when they spring
 * forward over it.
 */
function resolveWallClock(clock: WallClock, timeZone: string): Date {
  const asUtc = asUtcMs(clock);
  const before = offsetAt(asUtc - OFFSET_PROBE_MS, timeZone);
  const after = offsetAt(asUtc + OFFSET_PROBE_MS, timeZone);
  const valid = [asUtc - before, asUtc - after]
    .filter((candidate) =>
      sameWallClock(wallClockAt(candidate, timeZone), clock),
    )
    .sort((a, b) => a - b);
  if (valid.length > 0) return new Date(valid[0]);
  const fromMs = Math.min(asUtc - before, asUtc - after);
  const toMs = Math.max(asUtc - before, asUtc - after);
  return new Date(transitionBetween(fromMs, toMs, after, timeZone));
}

function isoWeekday(clock: WallClock): number {
  const day = new Date(
    Date.UTC(clock.year, clock.month - 1, clock.day),
  ).getUTCDay();
  return day === SUNDAY ? ISO_SUNDAY : day;
}

function addDays(clock: WallClock, days: number): WallClock {
  const shifted = new Date(
    Date.UTC(clock.year, clock.month - 1, clock.day + days),
  );
  return {
    ...clock,
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

interface LocalTime {
  hour: number;
  minute: number;
}

function parseTime(time: string | undefined): LocalTime {
  const match = TIME_PATTERN.exec(time ?? "");
  if (match === null) throw new RangeError(`invalid schedule time: ${time}`);
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function nextHourly(minute: number, timeZone: string, afterMs: number): Date {
  const start = floorToMinute(afterMs) + MS_PER_MINUTE;
  for (let step = 0; step < HOURLY_SCAN_MINUTES; step += 1) {
    const candidate = start + step * MS_PER_MINUTE;
    if (wallClockAt(candidate, timeZone).minute === minute) {
      return new Date(candidate);
    }
  }
  throw new RangeError(`no minute ${minute} found in ${timeZone}`);
}

function nextDaily(spec: ScheduleSpec, afterMs: number): Date {
  const { hour, minute } = parseTime(spec.time);
  const today = wallClockAt(afterMs, spec.timeZone);
  for (let offset = 0; offset < DAILY_SCAN_DAYS; offset += 1) {
    const day = { ...addDays(today, offset), hour, minute };
    if (spec.frequency === "weekly" && isoWeekday(day) !== spec.weekday) {
      continue;
    }
    const instant = resolveWallClock(day, spec.timeZone);
    if (instant.getTime() > afterMs) return instant;
  }
  throw new RangeError(`no occurrence found for ${spec.time}`);
}

/**
 * The first time a schedule runs strictly after `after`, computed in its zone:
 * hourly runs follow wall-clock minutes, so a day the clocks change has 23 or
 * 25 of them; a daily or weekly time that does not exist runs at the first
 * valid minute after it, and one that occurs twice runs at the first.
 *
 * @throws RangeError when the spec lacks the field its frequency needs
 */
export function nextOccurrence(spec: ScheduleSpec, after: Date): Date {
  const afterMs = after.getTime();
  if (spec.frequency === "hourly") {
    if (spec.minute === undefined) {
      throw new RangeError("an hourly schedule needs a minute");
    }
    return nextHourly(spec.minute, spec.timeZone, afterMs);
  }
  if (spec.frequency === "weekly" && spec.weekday === undefined) {
    throw new RangeError("a weekly schedule needs a weekday");
  }
  return nextDaily(spec, afterMs);
}
