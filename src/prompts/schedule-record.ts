import type { StoredSchedule } from "../db";
import { RUN_DEAD_AFTER_MS } from "../constants/prompts";
import { nextOccurrence } from "./schedule";

/**
 * The schedule with every absent field left out rather than set to
 * `undefined`, as an atomic patch must hold it.
 */
export function compactSchedule(schedule: StoredSchedule): StoredSchedule {
  const compact: StoredSchedule = {
    frequency: schedule.frequency,
    timeZone: schedule.timeZone,
    state: schedule.state,
    runningSince: schedule.runningSince ?? null,
  };
  if (schedule.minute !== undefined) compact.minute = schedule.minute;
  if (schedule.time !== undefined) compact.time = schedule.time;
  if (schedule.weekday !== undefined) compact.weekday = schedule.weekday;
  if (schedule.pausedReason !== undefined) {
    compact.pausedReason = schedule.pausedReason;
  }
  if (schedule.lastScheduledFor !== undefined) {
    compact.lastScheduledFor = schedule.lastScheduledFor;
  }
  if (schedule.lastRun !== undefined) {
    const { at, conversationId, outcome } = schedule.lastRun;
    compact.lastRun =
      conversationId === undefined
        ? { at, outcome }
        : { at, conversationId, outcome };
  }
  return compact;
}

/** When an active schedule next runs after `now`. */
export function nextRunAfter(schedule: StoredSchedule, now: Date): Date {
  return nextOccurrence(schedule, now);
}

/** Whether a run of the schedule is going, started less than the dead-run limit ago. */
export function isRunLive(schedule: StoredSchedule, now: Date): boolean {
  const since = schedule.runningSince ?? null;
  return (
    since !== null &&
    now.getTime() - new Date(since).getTime() < RUN_DEAD_AFTER_MS
  );
}
