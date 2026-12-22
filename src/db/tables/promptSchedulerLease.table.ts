import {
  Field,
  RegisterTable,
  Table,
} from "@antelopejs/interface-database-decorators";
import { CORE_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";

export const promptSchedulerLeaseTableName = "ai_prompt_scheduler_lease";

/**
 * The lease that makes one instance the scheduler's leader: its holder and
 * when it lapses. Every claim and renewal replaces `revision`.
 */
@RegisterTable(promptSchedulerLeaseTableName, CORE_SCHEMA_NAME)
export class PromptSchedulerLease extends Table {
  @Field("string") declare _id: string;
  @Field("string") declare revision: string;
  @Field("string") declare holder: string | null;
  @Field("date") declare expiresAt: Date;
}
