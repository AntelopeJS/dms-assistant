import { randomUUID } from "node:crypto";
import { HTTPResult } from "@antelopejs/interface-api";
import { z } from "zod";
import type { StoredSchedule } from "../db";
import { I18N_SECTIONS } from "../constants/i18n";
import {
  MINUTE_MAX,
  PROMPT_NAME_MAX_CHARS,
  PROMPT_TEXT_MAX_CHARS,
  SCHEDULES_PER_MEMBER_MAX,
  WEEKDAY_MAX,
  WEEKDAY_MIN,
} from "../constants/prompts";
import { i18nKey } from "../vocabulary";
import { compactSchedule, nextRunAfter } from "./schedule-record";
import {
  DuplicatePromptNameError,
  freshRevision,
  type PromptStore,
  type SavedPromptPatch,
  type SavedPromptRecord,
  tenantPromptStore,
} from "./store";

const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;
/** Attempts at one member edit while the scheduler writes the same row. */
const SWAP_ATTEMPTS = 3;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const PROMPT_FIELDS = ["name", "text", "schedule"] as const;
type PromptField = (typeof PROMPT_FIELDS)[number] | "body";

const ScheduleBodySchema = z.discriminatedUnion("frequency", [
  z.object({
    frequency: z.literal("hourly"),
    minute: z.number().int().min(0).max(MINUTE_MAX),
  }),
  z.object({
    frequency: z.literal("daily"),
    time: z.string().regex(TIME_PATTERN),
  }),
  z.object({
    frequency: z.literal("weekly"),
    time: z.string().regex(TIME_PATTERN),
    weekday: z.number().int().min(WEEKDAY_MIN).max(WEEKDAY_MAX),
  }),
]);

const PromptBodySchema = z.object({
  name: z.string().trim().min(1).max(PROMPT_NAME_MAX_CHARS),
  text: z
    .string()
    .max(PROMPT_TEXT_MAX_CHARS)
    .refine((text) => text.trim().length > 0),
  schedule: ScheduleBodySchema.nullable().optional(),
});

/** A schedule as the member sets it: the preset, without its zone. */
export type ScheduleBody = z.infer<typeof ScheduleBodySchema>;
/** The body of a create or an update. */
export type PromptBody = z.infer<typeof PromptBodySchema>;

/** The member a request acts for, in their tenant, and the zone their schedules read. */
export interface PromptOwner {
  userId: string;
  tenantId: string;
  timeZone: string;
}

/** A saved prompt as the routes answer it, dates as ISO strings. */
export interface SavedPromptView {
  _id: string;
  name: string;
  text: string;
  createdAt: string;
  updatedAt: string;
  schedule?: {
    frequency: StoredSchedule["frequency"];
    minute?: number;
    time?: string;
    weekday?: number;
    timeZone: string;
    state: StoredSchedule["state"];
    pausedReason?: StoredSchedule["pausedReason"];
    nextRunAt: string | null;
    lastRun?: {
      at: string;
      conversationId?: string;
      outcome: NonNullable<StoredSchedule["lastRun"]>["outcome"];
    };
  };
}

export interface SavedPromptList {
  results: SavedPromptView[];
  total: number;
}

function errorKey(...segments: string[]): string {
  return i18nKey(I18N_SECTIONS.ERRORS, "prompt", ...segments);
}

const LIMIT_PARAMS: Readonly<Record<PromptField, Record<string, number>>> = {
  name: { max: PROMPT_NAME_MAX_CHARS },
  text: { max: PROMPT_TEXT_MAX_CHARS },
  schedule: {},
  body: {},
};

function invalidField(field: PromptField): HTTPResult {
  return new HTTPResult(HTTP_BAD_REQUEST, {
    code: "bad_request",
    field,
    message: errorKey("invalid", field),
    params: LIMIT_PARAMS[field],
  });
}

function notFound(): HTTPResult {
  return new HTTPResult(HTTP_NOT_FOUND, {
    code: "not_found",
    message: errorKey("not_found"),
  });
}

function duplicateName(): HTTPResult {
  return new HTTPResult(HTTP_CONFLICT, {
    code: "duplicate_name",
    field: "name",
    message: errorKey("duplicate_name"),
  });
}

function editConflict(): HTTPResult {
  return new HTTPResult(HTTP_CONFLICT, {
    code: "conflict",
    message: errorKey("conflict"),
  });
}

function scheduleLimit(): HTTPResult {
  return new HTTPResult(HTTP_UNPROCESSABLE, {
    code: "schedule_limit",
    field: "schedule",
    message: errorKey("schedule_limit"),
    params: { max: SCHEDULES_PER_MEMBER_MAX },
  });
}

function fieldOf(issue: z.core.$ZodIssue | undefined): PromptField {
  const [head] = issue?.path ?? [];
  return PROMPT_FIELDS.find((field) => field === head) ?? "body";
}

/**
 * The body of a create or an update, validated.
 *
 * @throws HTTPResult 400 naming the first field at fault
 */
export function parsePromptBody(body: unknown): PromptBody {
  const parsed = PromptBodySchema.safeParse(body);
  if (!parsed.success) throw invalidField(fieldOf(parsed.error.issues[0]));
  return parsed.data;
}

function isoOrNull(date: Date | null): string | null {
  return date === null ? null : new Date(date).toISOString();
}

function scheduleView(
  schedule: StoredSchedule,
  nextRunAt: Date | null,
): NonNullable<SavedPromptView["schedule"]> {
  const view: NonNullable<SavedPromptView["schedule"]> = {
    frequency: schedule.frequency,
    timeZone: schedule.timeZone,
    state: schedule.state,
    nextRunAt: isoOrNull(nextRunAt),
  };
  if (schedule.minute !== undefined) view.minute = schedule.minute;
  if (schedule.time !== undefined) view.time = schedule.time;
  if (schedule.weekday !== undefined) view.weekday = schedule.weekday;
  if (schedule.pausedReason !== undefined) {
    view.pausedReason = schedule.pausedReason;
  }
  if (schedule.lastRun !== undefined) {
    view.lastRun = {
      at: new Date(schedule.lastRun.at).toISOString(),
      outcome: schedule.lastRun.outcome,
    };
    if (schedule.lastRun.conversationId !== undefined) {
      view.lastRun.conversationId = schedule.lastRun.conversationId;
    }
  }
  return view;
}

/** A stored prompt as the routes answer it. */
export function promptView(record: SavedPromptRecord): SavedPromptView {
  const view: SavedPromptView = {
    _id: record._id,
    name: record.name,
    text: record.text,
    createdAt: new Date(record.createdAt).toISOString(),
    updatedAt: new Date(record.updatedAt).toISOString(),
  };
  if (record.schedule !== null) {
    view.schedule = scheduleView(record.schedule, record.nextRunAt);
  }
  return view;
}

function matches(record: SavedPromptRecord, search: string): boolean {
  const needle = search.toLocaleLowerCase();
  return (
    record.name.toLocaleLowerCase().includes(needle) ||
    record.text.toLocaleLowerCase().includes(needle)
  );
}

function presetOf(
  body: ScheduleBody,
): Pick<StoredSchedule, "frequency" | "minute" | "time" | "weekday"> {
  if (body.frequency === "hourly") {
    return { frequency: body.frequency, minute: body.minute };
  }
  if (body.frequency === "daily") {
    return { frequency: body.frequency, time: body.time };
  }
  return { frequency: body.frequency, time: body.time, weekday: body.weekday };
}

/** The schedule a member saves: their preset in their zone, keeping the run history and a pause. */
function savedSchedule(
  body: ScheduleBody,
  timeZone: string,
  previous: StoredSchedule | null,
): StoredSchedule {
  return compactSchedule({
    ...presetOf(body),
    timeZone,
    state: previous?.state ?? "active",
    pausedReason: previous?.pausedReason,
    runningSince: previous?.runningSince ?? null,
    lastScheduledFor: previous?.lastScheduledFor,
    lastRun: previous?.lastRun,
  });
}

function nextRunOf(schedule: StoredSchedule | null, now: Date): Date | null {
  if (schedule === null || schedule.state !== "active") return null;
  return nextRunAfter(schedule, now);
}

/** The saved prompts routes and the Prompts page's data, on one member's own rows. */
export interface PromptService {
  list(owner: PromptOwner, search?: string): Promise<SavedPromptList>;
  /** @throws HTTPResult 409 `duplicate_name`, 422 `schedule_limit` */
  create(owner: PromptOwner, body: PromptBody): Promise<SavedPromptView>;
  /** @throws HTTPResult 404, 409, 422 */
  update(
    owner: PromptOwner,
    id: string,
    body: PromptBody,
  ): Promise<SavedPromptView>;
  /** @throws HTTPResult 404 */
  remove(owner: PromptOwner, id: string): Promise<void>;
  /** @throws HTTPResult 404, or 400 when the prompt has no schedule */
  pause(owner: PromptOwner, id: string): Promise<SavedPromptView>;
  /**
   * Makes the schedule active again from now. The caller has checked the
   * member still holds the assistant permission.
   *
   * @throws HTTPResult 404, or 400 when the prompt has no schedule
   */
  resume(owner: PromptOwner, id: string): Promise<SavedPromptView>;
  /** One of the member's prompts, if it is theirs. */
  findOwn(
    owner: Pick<PromptOwner, "userId" | "tenantId">,
    id: string,
  ): Promise<SavedPromptRecord | undefined>;
}

export interface PromptServiceOptions {
  storeFor?: (tenantId: string) => PromptStore;
  now?: () => Date;
}

type StoreFor = (tenantId: string) => PromptStore;

async function findOwnIn(
  storeFor: StoreFor,
  owner: Pick<PromptOwner, "userId" | "tenantId">,
  id: string,
): Promise<SavedPromptRecord | undefined> {
  const record = await storeFor(owner.tenantId).get(id);
  return record?.ownerId === owner.userId ? record : undefined;
}

/**
 * Refuses a name another of the member's prompts holds, and a schedule past
 * the member's limit.
 *
 * @throws HTTPResult 409 `duplicate_name`, 422 `schedule_limit`
 */
async function assertRoom(
  store: PromptStore,
  owner: PromptOwner,
  name: string,
  exceptId: string | undefined,
  addsSchedule: boolean,
): Promise<void> {
  const others = (await store.listByOwner(owner.userId)).filter(
    (record) => record._id !== exceptId,
  );
  if (others.some((record) => record.name === name)) throw duplicateName();
  const scheduled = others.filter((record) => record.schedule !== null);
  if (addsSchedule && scheduled.length >= SCHEDULES_PER_MEMBER_MAX) {
    throw scheduleLimit();
  }
}

/**
 * Reads, patches and swaps the member's row, again when the scheduler wrote
 * it meanwhile.
 *
 * @throws HTTPResult 404, 409
 */
async function editOwn(
  storeFor: StoreFor,
  owner: PromptOwner,
  id: string,
  patchOf: (record: SavedPromptRecord) => Promise<SavedPromptPatch>,
): Promise<SavedPromptView> {
  const store = storeFor(owner.tenantId);
  for (let attempt = 0; attempt < SWAP_ATTEMPTS; attempt += 1) {
    const record = await findOwnIn(storeFor, owner, id);
    if (record === undefined) throw notFound();
    const patch = await patchOf(record);
    const isSwapped = await store
      .swap(id, record.revision, patch)
      .catch((error: unknown) => {
        if (error instanceof DuplicatePromptNameError) throw duplicateName();
        throw error;
      });
    if (isSwapped) {
      const stored = await store.get(id);
      if (stored === undefined) throw notFound();
      return promptView(stored);
    }
  }
  throw editConflict();
}

function scheduleOf(record: SavedPromptRecord): StoredSchedule {
  if (record.schedule === null) throw invalidField("schedule");
  return record.schedule;
}

function newRecord(
  owner: PromptOwner,
  body: PromptBody,
  at: Date,
): SavedPromptRecord {
  const schedule =
    body.schedule === null || body.schedule === undefined
      ? null
      : savedSchedule(body.schedule, owner.timeZone, null);
  return {
    _id: randomUUID(),
    revision: freshRevision(),
    ownerId: owner.userId,
    name: body.name,
    text: body.text,
    schedule,
    nextRunAt: nextRunOf(schedule, at),
    createdAt: at,
    updatedAt: at,
  };
}

function updatePatch(
  owner: PromptOwner,
  body: PromptBody,
  record: SavedPromptRecord,
  at: Date,
): SavedPromptPatch {
  const patch: SavedPromptPatch = {
    name: body.name,
    text: body.text,
    updatedAt: at,
  };
  if (body.schedule === undefined) return patch;
  const schedule =
    body.schedule === null
      ? null
      : savedSchedule(body.schedule, owner.timeZone, record.schedule);
  return { ...patch, schedule, nextRunAt: nextRunOf(schedule, at) };
}

/** The service over the tenants' stores; the routes use the database's. */
export function createPromptService(
  options: PromptServiceOptions = {},
): PromptService {
  const storeFor = options.storeFor ?? tenantPromptStore;
  const now = options.now ?? (() => new Date());
  const edit = (
    owner: PromptOwner,
    id: string,
    patchOf: (record: SavedPromptRecord) => Promise<SavedPromptPatch>,
  ): Promise<SavedPromptView> => editOwn(storeFor, owner, id, patchOf);

  return {
    findOwn: (owner, id) => findOwnIn(storeFor, owner, id),

    async list(owner, search) {
      const needle = search?.trim() ?? "";
      const records = (await storeFor(owner.tenantId).listByOwner(owner.userId))
        .filter((record) => needle === "" || matches(record, needle))
        .sort((a, b) => a.name.localeCompare(b.name));
      return { results: records.map(promptView), total: records.length };
    },

    async create(owner, body) {
      const store = storeFor(owner.tenantId);
      const isScheduled = body.schedule !== null && body.schedule !== undefined;
      await assertRoom(store, owner, body.name, undefined, isScheduled);
      const record = newRecord(owner, body, now());
      try {
        await store.insert(record);
      } catch (error) {
        if (error instanceof DuplicatePromptNameError) throw duplicateName();
        throw error;
      }
      return promptView(record);
    },

    update(owner, id, body) {
      return edit(owner, id, async (record) => {
        const addsSchedule =
          body.schedule !== undefined &&
          body.schedule !== null &&
          record.schedule === null;
        await assertRoom(
          storeFor(owner.tenantId),
          owner,
          body.name,
          id,
          addsSchedule,
        );
        return updatePatch(owner, body, record, now());
      });
    },

    async remove(owner, id) {
      if ((await findOwnIn(storeFor, owner, id)) === undefined) {
        throw notFound();
      }
      await storeFor(owner.tenantId).remove(id);
    },

    pause(owner, id) {
      return edit(owner, id, async (record) => ({
        schedule: compactSchedule({
          ...scheduleOf(record),
          state: "paused",
          pausedReason: "member",
        }),
        nextRunAt: null,
        updatedAt: now(),
      }));
    },

    resume(owner, id) {
      return edit(owner, id, async (record) => {
        const at = now();
        const schedule = compactSchedule({
          ...scheduleOf(record),
          state: "active",
          pausedReason: undefined,
        });
        return { schedule, nextRunAt: nextRunOf(schedule, at), updatedAt: at };
      });
    },
  };
}

/** The service the routes answer from, over the tenants' databases. */
export const promptService: PromptService = createPromptService();
