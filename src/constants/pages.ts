import { MODULE_ID, ROUTE_PREFIX } from "./module";

export const AI_MODULE_ICON = "i-ph-sparkle";
export const AI_MODULE_LANDING_PAGE = "settings";

/** Where the module's pages live in the dashboard. */
const MODULE_PAGES_PATH = "/modules/ai";

export const PAGE_IDS = {
  SETTINGS: "settings",
  CHANGES: "changes",
  ACTIVITY: "activity",
  PROMPTS: "prompts",
} as const;

/**
 * The Assistant menu entry, outside the module: open to every member who may
 * chat, where the module's own pages are the platform owner's.
 */
export const ASSISTANT_CATEGORY_ID = "assistant";
export const ASSISTANT_CATEGORY_ORDER = 50;
const ASSISTANT_PAGES_PATH = `/${ASSISTANT_CATEGORY_ID}`;

export const PAGE_ORDER = {
  SETTINGS: 0,
  CHANGES: 1,
  ACTIVITY: 2,
  PROMPTS: 0,
} as const;

/** The period selector of the Activity page, which its audit log follows. */
export const ACTIVITY_PERIOD_SCOPE = "ai-activity";
/** Shared by the module's period selectors: the period follows the owner. */
export const PERIOD_REMEMBER_KEY = MODULE_ID;

/** Rows a page of the audit log holds, and each "Load more" adds. */
export const ACTIVITY_PAGE_SIZE = 25;
/** Days of the Settings › Usage chart. */
const USAGE_DAYS = 14;

/** The routes the pages read, by what they serve. */
export const PAGE_ROUTES = {
  STATUS_BANNER: `${ROUTE_PREFIX}/status/banner`,
  SIDECAR_RESTART: `${ROUTE_PREFIX}/sidecar/restart`,
  CONNECTION_BANNER: `${ROUTE_PREFIX}/connection/banner`,
  CODEX_ACCOUNT_BANNER: `${ROUTE_PREFIX}/codex/account/banner`,
  CODEX_LOGOUT: `${ROUTE_PREFIX}/codex/logout`,
  CODEX_CALLBACK: `${ROUTE_PREFIX}/codex/callback`,
  USAGE: `${ROUTE_PREFIX}/metrics/usage?days=${USAGE_DAYS}`,
  USAGE_SUMMARY: `${ROUTE_PREFIX}/metrics/usage/summary?days=${USAGE_DAYS}`,
  CHANGES: `${ROUTE_PREFIX}/changes`,
  ACTIVITY: `${ROUTE_PREFIX}/activity`,
  ACTIVITY_EXPORT: `${ROUTE_PREFIX}/activity/export.csv`,
  SETTINGS: `${ROUTE_PREFIX}/settings`,
  PROMPT_ROWS: `${ROUTE_PREFIX}/prompts-page/rows`,
  PROMPT_ROW: `${ROUTE_PREFIX}/prompts-page/rows/{{row._id}}`,
  PROMPT_DRAFT: `${ROUTE_PREFIX}/prompts-page/draft`,
  PROMPT_PAUSE: `${ROUTE_PREFIX}/prompts/{{row._id}}/pause`,
  PROMPT_RESUME: `${ROUTE_PREFIX}/prompts/{{row._id}}/resume`,
  PROMPT_DELETE: `${ROUTE_PREFIX}/prompts/{{row._id}}`,
} as const;

/** Dashboard links between the pages. */
export const PAGE_LINKS = {
  ACTIVITY: `${MODULE_PAGES_PATH}/${PAGE_IDS.ACTIVITY}`,
  PROMPTS: `${ASSISTANT_PAGES_PATH}/${PAGE_IDS.PROMPTS}`,
} as const;

/**
 * The queries of the Prompts page the chat panel follows: open a
 * conversation, run a saved prompt, or put it in the composer as a draft.
 */
export const PROMPTS_PAGE_QUERIES = {
  CONVERSATION: "conversation",
  RUN: "run",
  DRAFT: "draft",
} as const;
