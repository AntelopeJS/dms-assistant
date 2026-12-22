import { HTTPResult } from "@antelopejs/interface-api";
import type { CellSubline } from "@antelopejs/interface-dms/base";
import type { ComposedText } from "@antelopejs/interface-dms/base/types";
import { z } from "zod";
import { I18N_SECTIONS } from "../../constants/i18n";
import {
  MINUTE_MAX,
  SCHEDULE_FREQUENCIES,
  type ScheduleState,
  WEEKDAY_MAX,
  WEEKDAY_MIN,
} from "../../constants/prompts";
import type { SavedPromptView, ScheduleBody } from "../../prompts/service";
import { i18nKey } from "../../vocabulary";

const HTTP_BAD_REQUEST = 400;
const EXCERPT_MAX_CHARS = 120;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const MINUTE_DIGITS = 2;
const WHITESPACE = /\s+/g;

/** What the Prompts page's form offers besides the three presets: no schedule. */
export const NOT_SCHEDULED = "none";
export const FORM_FREQUENCIES = [
  NOT_SCHEDULED,
  ...SCHEDULE_FREQUENCIES,
] as const;
type FormFrequency = (typeof FORM_FREQUENCIES)[number];

/** A new prompt's schedule, before the member picks one. */
const DEFAULT_TIME = "09:00";
const DEFAULT_MINUTE = 0;
const DEFAULT_WEEKDAY = "1";

/** One row of the Prompts page's table: a saved prompt and its schedule, flat. */
export interface PromptRow {
  _id: string;
  name: string;
  text: string;
  /** The text on one line, cut short, under the name. */
  excerpt: string;
  /** "Weekly, Monday 09:00 (Europe/Paris)", or `null` when not scheduled. */
  schedule: ComposedText | null;
  state: ScheduleState | null;
  /** Why the schedule is paused, under its state. */
  stateReason: string | null;
  lastRunOutcome: "completed" | "failed" | null;
  /** When the last run started, under its outcome. */
  lastRunAt: CellSubline | null;
  lastRunConversationId: string | null;
  nextRunAt: string | null;
}

/** The Prompts page's form: a saved prompt with its schedule spread into fields. */
export interface PromptFormValues {
  name: string;
  text: string;
  frequency: FormFrequency;
  minute: number;
  time: string;
  /** "1" (Monday) to "7", a select's value. */
  weekday: string;
  /** Where the schedule's times are read: shown, never edited. */
  timeZone: string;
}

function promptsKey(...segments: string[]): string {
  return i18nKey(I18N_SECTIONS.PROMPTS, ...segments);
}

/** The label key of a weekday, 1 (Monday) to 7. */
export function weekdayKey(weekday: number | string): string {
  return promptsKey("weekdays", String(weekday));
}

function scheduleSummary(
  schedule: NonNullable<SavedPromptView["schedule"]>,
): ComposedText {
  const zone = schedule.timeZone;
  if (schedule.frequency === "hourly") {
    const minute = String(schedule.minute ?? 0).padStart(MINUTE_DIGITS, "0");
    return { key: promptsKey("schedule", "hourly"), params: { minute, zone } };
  }
  const time = schedule.time ?? DEFAULT_TIME;
  if (schedule.frequency === "daily") {
    return { key: promptsKey("schedule", "daily"), params: { time, zone } };
  }
  return {
    key: promptsKey("schedule", "weekly"),
    params: {
      weekday: { key: weekdayKey(schedule.weekday ?? WEEKDAY_MIN) },
      time,
      zone,
    },
  };
}

function excerptOf(text: string): string {
  const line = text.replace(WHITESPACE, " ").trim();
  return line.length > EXCERPT_MAX_CHARS
    ? `${line.slice(0, EXCERPT_MAX_CHARS - 1)}…`
    : line;
}

/** A saved prompt as the Prompts page's table lists it. */
export function promptRow(view: SavedPromptView): PromptRow {
  const { schedule } = view;
  const lastRun = schedule?.lastRun;
  return {
    _id: view._id,
    name: view.name,
    text: view.text,
    excerpt: excerptOf(view.text),
    schedule: schedule === undefined ? null : scheduleSummary(schedule),
    state: schedule?.state ?? null,
    stateReason:
      schedule?.pausedReason === undefined
        ? null
        : promptsKey("paused_reason", schedule.pausedReason),
    lastRunOutcome: lastRun?.outcome ?? null,
    lastRunAt:
      lastRun === undefined
        ? null
        : {
            text: {
              key: promptsKey("last_run", "at"),
              params: { when: { type: "relative", value: lastRun.at } },
            },
          },
    lastRunConversationId: lastRun?.conversationId ?? null,
    nextRunAt: schedule?.nextRunAt ?? null,
  };
}

/** What the create form starts with: no schedule, and the zone one would run in. */
export function draftFormValues(timeZone: string): PromptFormValues {
  return {
    name: "",
    text: "",
    frequency: NOT_SCHEDULED,
    minute: DEFAULT_MINUTE,
    time: DEFAULT_TIME,
    weekday: DEFAULT_WEEKDAY,
    timeZone,
  };
}

/**
 * A saved prompt as the edit form shows it. The zone is the schedule's own,
 * else the one a new schedule would take.
 */
export function promptFormValues(
  view: SavedPromptView,
  timeZone: string,
): PromptFormValues {
  const draft = draftFormValues(view.schedule?.timeZone ?? timeZone);
  const schedule = view.schedule;
  return {
    ...draft,
    name: view.name,
    text: view.text,
    frequency: schedule?.frequency ?? NOT_SCHEDULED,
    minute: schedule?.minute ?? draft.minute,
    time: schedule?.time ?? draft.time,
    weekday:
      schedule?.weekday === undefined
        ? draft.weekday
        : String(schedule.weekday),
  };
}

const NumberLikeSchema = z.union([z.number(), z.string()]).nullable();

/**
 * What the form sends. A field the form hides (the minute of a daily
 * schedule) is not sent, and an edit may send only what changed: every field
 * is optional, and an absent one keeps the value the form opened with.
 */
const FormBodySchema = z.looseObject({
  name: z.string().optional(),
  text: z.string().optional(),
  frequency: z.string().optional(),
  minute: NumberLikeSchema.optional(),
  time: z.string().nullable().optional(),
  weekday: NumberLikeSchema.optional(),
});

/** The Prompts page form's body, its fields as the form sent them. */
export type PromptFormBody = z.infer<typeof FormBodySchema>;

/** A saved prompt's name, text and schedule, before the service checks them. */
export interface PromptBodyDraft {
  name: string;
  text: string;
  /** Absent: the schedule stays as it is. `null`: no schedule. */
  schedule?: ScheduleBody | null;
}

const WholeNumberSchema = z
  .union([z.number(), z.string().trim().min(1).transform(Number)])
  .pipe(z.number().int());

type FormField = "frequency" | "minute" | "time" | "weekday";

function invalidSchedule(field: FormField): HTTPResult {
  return new HTTPResult(HTTP_BAD_REQUEST, {
    code: "bad_request",
    field,
    message: i18nKey(I18N_SECTIONS.ERRORS, "prompt", "invalid", "schedule"),
    params: {},
  });
}

/**
 * The form's body, parsed where the request hands it over.
 *
 * @throws HTTPResult 400 when it is no form body at all
 */
export function parsePromptForm(body: unknown): PromptFormBody {
  const parsed = FormBodySchema.safeParse(body);
  if (parsed.success) return parsed.data;
  throw new HTTPResult(HTTP_BAD_REQUEST, {
    code: "bad_request",
    field: "body",
    message: i18nKey(I18N_SECTIONS.ERRORS, "prompt", "invalid", "body"),
    params: {},
  });
}

function wholeNumberIn(
  value: number | string | null,
  min: number,
  max: number,
): number | undefined {
  const parsed = WholeNumberSchema.safeParse(value);
  return parsed.success && parsed.data >= min && parsed.data <= max
    ? parsed.data
    : undefined;
}

function frequencyOf(value: string): FormFrequency | undefined {
  return FORM_FREQUENCIES.find((frequency) => frequency === value);
}

/**
 * The schedule the form's fields describe, `null` for none.
 *
 * @throws HTTPResult 400 naming the form field at fault
 */
function scheduleOfForm(values: {
  frequency: string;
  minute: number | string | null;
  time: string;
  weekday: number | string | null;
}): ScheduleBody | null {
  const frequency = frequencyOf(values.frequency);
  if (frequency === undefined) throw invalidSchedule("frequency");
  if (frequency === NOT_SCHEDULED) return null;
  if (frequency === "hourly") {
    const minute = wholeNumberIn(values.minute, 0, MINUTE_MAX);
    if (minute === undefined) throw invalidSchedule("minute");
    return { frequency, minute };
  }
  const time = values.time.trim();
  if (!TIME_PATTERN.test(time)) throw invalidSchedule("time");
  if (frequency === "daily") return { frequency, time };
  const weekday = wholeNumberIn(values.weekday, WEEKDAY_MIN, WEEKDAY_MAX);
  if (weekday === undefined) throw invalidSchedule("weekday");
  return { frequency, time, weekday };
}

function sameSchedule(
  left: ScheduleBody | null,
  right: ScheduleBody | null,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * The body the saved prompts service takes, from what the Prompts page's form
 * sent over the values it opened with. The schedule is left out when the
 * form did not change it, so an edit of the name alone keeps the schedule as
 * it stands.
 *
 * @throws HTTPResult 400 naming the form field at fault
 */
export function promptBodyOfForm(
  sent: PromptFormBody,
  opened: PromptFormValues,
): PromptBodyDraft {
  const values = {
    ...opened,
    name: sent.name ?? opened.name,
    text: sent.text ?? opened.text,
    frequency: sent.frequency ?? opened.frequency,
    minute: sent.minute === undefined ? opened.minute : sent.minute,
    time: sent.time ?? opened.time,
    weekday: sent.weekday === undefined ? opened.weekday : sent.weekday,
  };
  const schedule = scheduleOfForm(values);
  const base = { name: values.name, text: values.text };
  return sameSchedule(schedule, scheduleOfForm(opened))
    ? base
    : { ...base, schedule };
}
