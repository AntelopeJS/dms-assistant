import { ROUTE_PREFIX } from "./module";
import { PAGE_LINKS, PROMPTS_PAGE_QUERIES } from "./pages";

const MS_PER_SECOND = 1_000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;

/** The saved prompts routes, under the module's prefix. */
export const PROMPTS_ROUTE_PREFIX = `${ROUTE_PREFIX}/prompts`;
export const PROMPT_ID_PARAM = "id";
export const PROMPT_ROUTES = {
  ONE: `/:${PROMPT_ID_PARAM}`,
  PAUSE: `/:${PROMPT_ID_PARAM}/pause`,
  RESUME: `/:${PROMPT_ID_PARAM}/resume`,
} as const;

/** The Prompts page, where a notification about a schedule leads. */
export const PROMPTS_PAGE_LINK = PAGE_LINKS.PROMPTS;
/** The query of the Prompts page that opens the chat on one conversation. */
export const PROMPTS_PAGE_CONVERSATION_QUERY =
  PROMPTS_PAGE_QUERIES.CONVERSATION;

export const PROMPT_NAME_MAX_CHARS = 80;
export const PROMPT_TEXT_MAX_CHARS = 20_000;
/** How many of one member's saved prompts may carry a schedule. */
export const SCHEDULES_PER_MEMBER_MAX = 10;

export const SCHEDULE_FREQUENCIES = ["hourly", "daily", "weekly"] as const;
export type ScheduleFrequency = (typeof SCHEDULE_FREQUENCIES)[number];
export const SCHEDULE_STATES = ["active", "paused"] as const;
export type ScheduleState = (typeof SCHEDULE_STATES)[number];
/** Why a schedule is paused: by its member, or by the module. */
const PAUSED_REASONS = ["member", "permission_lost", "member_removed"] as const;
export type PausedReason = (typeof PAUSED_REASONS)[number];
export const RUN_OUTCOMES = ["completed", "failed"] as const;
export type RunOutcome = (typeof RUN_OUTCOMES)[number];

export const MINUTE_MAX = 59;
export const WEEKDAY_MIN = 1;
export const WEEKDAY_MAX = 7;
/** The zone a schedule falls back to when neither the profile nor the browser names one. */
export const DEFAULT_TIME_ZONE = "UTC";
/** The cookie the dashboard keeps the browser's time zone in. */
export const TIME_ZONE_COOKIE = "dms-time-zone";

/** How often every instance tries the lease, and the leader looks for due runs. */
export const SCHEDULER_TICK_MS = 30 * MS_PER_SECOND;
/** How long a lease lives without a renewal. */
export const SCHEDULER_LEASE_TTL_MS = 90 * MS_PER_SECOND;
/** A run started longer ago than this is taken as dead, and its schedule claimable again. */
export const RUN_DEAD_AFTER_MS = 30 * MS_PER_MINUTE;
/** The closest two runs of one schedule may be. */
export const RUN_MIN_SPACING_MS = MS_PER_HOUR;
/** How long a scheduled turn may run before it counts as failed. */
export const RUN_TIMEOUT_MS = 15 * MS_PER_MINUTE;
/** Scheduled runs the leader keeps going at once, across tenants. */
export const RUNS_IN_FLIGHT_MAX = 3;

/** The one row of the lease table. */
export const SCHEDULER_LEASE_ID = "saved-prompts";

/** The member token client of a scheduled run, which the audit trail records. */
export const SCHEDULED_TOKEN_CLIENT = "scheduled-prompt";
/** The user agent of the sign-in session a scheduled run makes. */
export const SCHEDULED_SESSION_AGENT = "DMS Assistant scheduled prompt";

export const NOTIFICATION_CATEGORY_ID = "dms-assistant";
export const NOTIFICATION_SUBJECT_ID = "dms-assistant.scheduled-prompt";
export const NOTIFICATION_ICON = "i-ph-clock-clockwise";
/** Namespaces the run notifications' idempotency keys among every module's. */
export const NOTIFICATION_KEY_PREFIX = "dms-assistant:prompt-run";

export const PROMPTS_LOG_PREFIX = "[dms-assistant prompts]";

/** The module's part of the tenant data export, under `modules/dms-assistant`. */
export const TENANT_EXPORT_MODULE_ID = "dms-assistant";
