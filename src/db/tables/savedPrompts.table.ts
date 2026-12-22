import {
  CreationTime,
  Field,
  Index,
  RegisterTable,
  Table,
  UpdateTime,
} from "@antelopejs/interface-database-decorators";
import { TENANT_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";
import type {
  PausedReason,
  RunOutcome,
  ScheduleFrequency,
  ScheduleState,
} from "../../constants/prompts";

export const savedPromptsTableName = "ai_saved_prompts";
/** The index that keeps one member's prompt names unique. */
export const SAVED_PROMPT_OWNER_NAME_INDEX = "owner_name";

/** How the last run of a schedule ended. */
export interface StoredLastRun {
  at: Date;
  conversationId?: string;
  outcome: RunOutcome;
}

/** When a saved prompt runs on its own, and where its runs stand. */
export interface StoredSchedule {
  frequency: ScheduleFrequency;
  minute?: number;
  time?: string;
  weekday?: number;
  timeZone: string;
  state: ScheduleState;
  pausedReason?: PausedReason;
  /** Set by the claim that starts a run, `null` once it ended. */
  runningSince: Date | null;
  /** The occurrence the last claim ran for: the next must be an hour later at least. */
  lastScheduledFor?: Date;
  lastRun?: StoredLastRun;
}

/**
 * A prompt a member saved, in their tenant's own instance. `revision` changes
 * on every write, so the scheduler's claim and the member's edits never
 * overwrite each other. `nextRunAt` is the scheduler's claim key: set while
 * the schedule is active, `null` otherwise.
 */
@RegisterTable(savedPromptsTableName, TENANT_SCHEMA_NAME)
export class SavedPrompt extends Table {
  @Field("string") declare _id: string;

  @Field("string") declare revision: string;

  @Index({ group: SAVED_PROMPT_OWNER_NAME_INDEX, unique: true })
  @Index({ crossInstance: true })
  @Field("string")
  declare ownerId: string;

  @Index({ group: SAVED_PROMPT_OWNER_NAME_INDEX })
  @Field("string")
  declare name: string;

  @Field("string") declare text: string;

  @Field("any") declare schedule: StoredSchedule | null;

  @Index()
  @Field("date")
  declare nextRunAt: Date | null;

  @CreationTime()
  @Field("date")
  declare createdAt: Date;

  @UpdateTime()
  @Field("date")
  declare updatedAt: Date;
}
