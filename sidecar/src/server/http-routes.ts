import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  type ActivityRecord,
  buildActivityRecords,
} from "../audit/activity.js";
import {
  buildActivityDetail,
  diffFromArgs,
  queryActivity,
} from "../audit/activity-query.js";
import { defaultModeOf } from "../agent/effective-mode.js";
import { getBuilderAvailable } from "../builder/capability.js";
import {
  CHANGE_SET_ERRORS,
  ChangeSetActionError,
  type ChangeSetErrorCode,
  toSummary,
} from "../checkpoints/checkpoints.js";
import { HTTP_STATUS } from "../constants/http.js";
import {
  buildAllowed,
  buildKpi,
  buildSeries,
  buildTopTools,
  buildUsage,
  type MetricSources,
} from "../metrics/aggregate.js";
import { KPI_METRICS, type KpiMetric } from "../metrics/types.js";
import type { CodexModelOption } from "../providers/codex/model-catalog.js";
import { getProviderStatuses } from "../providers/registry.js";
import { buildSkillCatalog } from "../skills/build-catalog.js";
import { enrichSkills, skillConflicts } from "../skills/skill-usage.js";
import type { SkillSource } from "../skills/types.js";
import type { ConversationStore } from "../state/conversations.js";
import type { SettingsStore } from "../state/settings-store.js";
import { readSidecarVersion } from "../state/sidecar-version.js";
import type { ChangeSetRecord } from "../state/types.js";
import { handleChangeSetAction } from "./change-set-actions.js";
import type { ProductionProfile } from "../state/production-profile.js";
import { accessStatusOf } from "./access-status.js";
import { type ViewerActivity, viewerActivity } from "./chat-events.js";
import type { SettingsApplier } from "./http.js";
import { readBody, sendJson } from "./http-io.js";
import {
  optionalParam,
  parseActivityExportQuery,
  parseActivityQuery,
  parseCount,
  parseLimit,
  parseWindow,
} from "./http-params.js";
import { forgetOwnerConversations } from "./forget-conversation.js";
import { conversationRefusal } from "./message-gate.js";
import type { SidecarServices } from "./services.js";

const DEFAULT_TOP_LIMIT = 5;
const DEFAULT_USAGE_DAYS = 14;
const MS_PER_DAY = 86_400_000;
const VIEWER_PARAM = "viewer";
const OWNER_PARAM = "owner";

export interface ApiDeps {
  conversationStore: ConversationStore;
  settingsStore: SettingsStore;
  settingsApplier: SettingsApplier;
  getSkillSources: () => SkillSource[];
  /** Codex's model catalog; empty where no app-server can be started to read it. */
  readCodexModels: () => Promise<CodexModelOption[]>;
  services: () => SidecarServices | undefined;
  port: number;
  /** The project's root, where an agent's CLI is looked for and its sessions start. */
  hostProjectRoot: string;
  /** What the backend derived from its config in production; absent in development. */
  profile?: ProductionProfile;
}

interface RouteMatch {
  params: string[];
  query: URLSearchParams;
  getSkillSources?: () => SkillSource[];
}

interface RouteBase {
  method: string;
  pattern: RegExp;
}

interface StoreRoute extends RouteBase {
  isStandalone?: false;
  handle: (
    req: IncomingMessage,
    res: ServerResponse,
    deps: ApiDeps,
    match: RouteMatch,
  ) => void | Promise<void>;
}

/** Served even without the conversation and settings stores. */
interface StandaloneRoute extends RouteBase {
  isStandalone: true;
  handle: (
    req: IncomingMessage,
    res: ServerResponse,
    deps: ApiDeps | null,
    match: RouteMatch,
  ) => void | Promise<void>;
}

export type ApiRoute = StoreRoute | StandaloneRoute;

const STATUS_BY_ERROR: Record<ChangeSetErrorCode, number> = {
  [CHANGE_SET_ERRORS.NOT_FOUND]: HTTP_STATUS.NOT_FOUND,
  [CHANGE_SET_ERRORS.WRONG_STATE]: HTTP_STATUS.CONFLICT,
  [CHANGE_SET_ERRORS.UNAVAILABLE]: HTTP_STATUS.CONFLICT,
};

function changeSets(deps: ApiDeps): ChangeSetRecord[] {
  return deps.services()?.checkpoints.all() ?? [];
}

function activityRecords(deps: ApiDeps): ActivityRecord[] {
  const services = deps.services();
  const entries = deps.conversationStore.entries();
  return buildActivityRecords({
    entries,
    changeSets: changeSets(deps),
    pending: entries.flatMap(
      (e) => services?.permissionBus.getPendingForConversation(e.id) ?? [],
    ),
    running: new Set(services?.turns.runningIds() ?? []),
    hostProjectRoot: services?.hostProjectRoot ?? "",
  });
}

function metricSources(deps: ApiDeps): MetricSources {
  let records: ActivityRecord[] | undefined;
  return {
    get records() {
      records ??= activityRecords(deps);
      return records;
    },
    changeSets: changeSets(deps),
    entries: deps.conversationStore.entries(),
  };
}

const NO_ACTIVITY: ViewerActivity = {
  workingConversations: 0,
  pendingApprovals: 0,
  pendingQuestions: 0,
};

function statusOf(activity: ViewerActivity) {
  if (activity.pendingApprovals + activity.pendingQuestions > 0) {
    return "waiting";
  }
  return activity.workingConversations > 0 ? "working" : "ready";
}

/**
 * The assistant's status. Its counts and its `status` cover the conversations
 * the `viewer` query parameter's person may see, as their conversation list
 * does; a request naming nobody is read as a connection that named no actor.
 */
async function statusRoute(
  res: ServerResponse,
  deps: ApiDeps,
  match: RouteMatch,
) {
  const services = deps.services();
  const settings = deps.settingsStore.get();
  const activity =
    services === undefined
      ? NO_ACTIVITY
      : viewerActivity(services, optionalParam(match.query, "viewer") ?? null);
  sendJson(res, HTTP_STATUS.OK, {
    status: statusOf(activity),
    provider: settings.provider,
    providers: getProviderStatuses({
      hostProjectRoot: deps.hostProjectRoot,
    }),
    builderAvailable: getBuilderAvailable(),
    mode: defaultModeOf(settings),
    generationMode: settings.generationMode,
    ...activity,
    access: accessStatusOf(deps.profile, deps.hostProjectRoot),
    port: deps.port,
    version: await readSidecarVersion(),
    checkpointsAvailable: services?.checkpoints.isAvailable() ?? false,
  });
}

function isKpiMetric(value: string): value is KpiMetric {
  return KPI_METRICS.some((metric) => metric === value);
}

function kpiRoute(res: ServerResponse, deps: ApiDeps, match: RouteMatch) {
  const metric = match.params[0] ?? "";
  if (!isKpiMetric(metric)) {
    sendJson(res, HTTP_STATUS.NOT_FOUND, { message: "Unknown metric." });
    return;
  }
  sendJson(
    res,
    HTTP_STATUS.OK,
    buildKpi(metricSources(deps), metric, parseWindow(match.query)),
  );
}

function usageRoute(res: ServerResponse, deps: ApiDeps, match: RouteMatch) {
  const days = Math.max(1, parseCount(match.query, "days", DEFAULT_USAGE_DAYS));
  const toMs = Date.now();
  const startOfToday = Math.floor(toMs / MS_PER_DAY) * MS_PER_DAY;
  const fromMs = startOfToday - (days - 1) * MS_PER_DAY;
  sendJson(
    res,
    HTTP_STATUS.OK,
    buildUsage(metricSources(deps), { fromMs, toMs }),
  );
}

async function activityDetailRoute(
  res: ServerResponse,
  deps: ApiDeps,
  match: RouteMatch,
) {
  const record = activityRecords(deps).find((r) => r.id === match.params[0]);
  if (record === undefined) {
    sendJson(res, HTTP_STATUS.NOT_FOUND, { message: "Unknown activity." });
    return;
  }
  const diff =
    record.changeSetId === undefined
      ? diffFromArgs(record)
      : await changeSetDiff(deps, record);
  sendJson(res, HTTP_STATUS.OK, buildActivityDetail(record, diff));
}

async function changeSetDiff(deps: ApiDeps, record: ActivityRecord) {
  const checkpoints = deps.services()?.checkpoints;
  if (checkpoints === undefined || record.changeSetId === undefined)
    return undefined;
  const files = await checkpoints
    .fileDetails(record.changeSetId)
    .catch(() => []);
  const own = files.filter((file) => record.target.endsWith(file.path));
  const shown = own.length > 0 ? own : files;
  return shown.map((file) => ({ path: file.path, hunks: file.hunks }));
}

function listChangesRoute(
  res: ServerResponse,
  deps: ApiDeps,
  match: RouteMatch,
) {
  const scope = optionalParam(match.query, "scope");
  const state = optionalParam(match.query, "state");
  const matching = changeSets(deps)
    .filter((c) => scope === undefined || c.scope === scope)
    .filter((c) => state === undefined || c.state === state)
    .sort((a, b) => b.createdAtMs - a.createdAtMs);
  const offset = parseCount(match.query, "offset", 0);
  const limit = parseLimit(match.query);
  sendJson(res, HTTP_STATUS.OK, {
    results: matching.slice(offset, offset + limit).map(toSummary),
    total: matching.length,
  });
}

function sendActionError(res: ServerResponse, err: ChangeSetActionError): void {
  sendJson(res, STATUS_BY_ERROR[err.code], { message: err.message });
}

async function changeDetailRoute(
  res: ServerResponse,
  deps: ApiDeps,
  match: RouteMatch,
) {
  const services = deps.services();
  const record = services?.checkpoints.get(match.params[0] ?? "") ?? null;
  if (services === undefined || record === null) {
    sendJson(res, HTTP_STATUS.NOT_FOUND, { message: "Unknown change set." });
    return;
  }
  const conversation = deps.conversationStore
    .entries()
    .find((e) => e.id === record.conversationId);
  sendJson(res, HTTP_STATUS.OK, {
    changeSet: toSummary(record),
    files: await services.checkpoints.fileDetails(record.id),
    conversationTitle: conversation?.title ?? record.title,
    pagePath: record.pagePath,
  });
}

/**
 * Which later change sets the preview lists: every one, or with a `viewer`
 * (the chat's), only those on conversations the viewer may use, the ones an
 * undo over their chat takes along.
 */
function previewedBy(
  deps: ApiDeps,
  match: RouteMatch,
): (later: ChangeSetRecord) => boolean {
  const viewer = optionalParam(match.query, VIEWER_PARAM);
  if (viewer === undefined) return () => true;
  return (later) =>
    conversationRefusal(
      deps.conversationStore,
      viewer,
      later.conversationId,
    ) === null;
}

function undoPreviewRoute(
  res: ServerResponse,
  deps: ApiDeps,
  match: RouteMatch,
) {
  const checkpoints = deps.services()?.checkpoints;
  try {
    if (checkpoints === undefined) {
      throw new ChangeSetActionError(
        CHANGE_SET_ERRORS.NOT_FOUND,
        "Unknown change set.",
      );
    }
    sendJson(
      res,
      HTTP_STATUS.OK,
      checkpoints.undoPreview(match.params[0] ?? "", previewedBy(deps, match)),
    );
  } catch (err) {
    if (!(err instanceof ChangeSetActionError)) throw err;
    sendActionError(res, err);
  }
}

const ActionBodySchema = z
  .object({
    includeLater: z.boolean().optional().catch(undefined),
    actor: z.string().optional().catch(undefined),
  })
  .catch({});

function changeActionRoute(
  action: "undo" | "redo",
  resultKey: string,
): StoreRoute["handle"] {
  return async (req, res, deps, match) => {
    const services = deps.services();
    const raw = await readBody(req);
    try {
      const body = ActionBodySchema.parse(raw === "" ? {} : JSON.parse(raw));
      if (services === undefined) {
        throw new ChangeSetActionError(
          CHANGE_SET_ERRORS.NOT_FOUND,
          "Unknown change set.",
        );
      }
      const ids = await handleChangeSetAction(
        services,
        {
          changeSetId: match.params[0] ?? "",
          action,
          includeLater: body.includeLater === true,
        },
        { name: body.actor, mayUse: () => true },
      );
      sendJson(res, HTTP_STATUS.OK, { [resultKey]: ids });
    } catch (err) {
      if (err instanceof SyntaxError) {
        sendJson(res, HTTP_STATUS.BAD_REQUEST, { message: "Invalid body." });
        return;
      }
      if (!(err instanceof ChangeSetActionError)) throw err;
      sendActionError(res, err);
    }
  };
}

async function skillsRoute(
  res: ServerResponse,
  deps: ApiDeps | null,
  match: RouteMatch,
) {
  const sources = match.getSkillSources?.() ?? [];
  const catalog = await buildSkillCatalog(sources);
  const entries = deps?.conversationStore.entries() ?? [];
  sendJson(res, HTTP_STATUS.OK, {
    ...catalog,
    items: enrichSkills(catalog, entries, Date.now()),
  });
}

/**
 * Deletes every conversation the person the `owner` query parameter names
 * owns, and answers their ids once they are gone. A request that names no
 * owner deletes nothing.
 */
async function deleteOwnerConversationsRoute(
  res: ServerResponse,
  deps: ApiDeps,
  match: RouteMatch,
) {
  const owner = optionalParam(match.query, OWNER_PARAM);
  if (owner === undefined) {
    sendJson(res, HTTP_STATUS.BAD_REQUEST, { message: "Name the owner." });
    return;
  }
  const services = deps.services();
  if (services === undefined) {
    sendJson(res, HTTP_STATUS.UNAVAILABLE, { message: "Not ready." });
    return;
  }
  sendJson(res, HTTP_STATUS.OK, {
    deleted: await forgetOwnerConversations(services, owner),
  });
}

async function conflictsRoute(res: ServerResponse, match: RouteMatch) {
  const catalog = await buildSkillCatalog(match.getSkillSources?.() ?? []);
  sendJson(res, HTTP_STATUS.OK, { conflicts: skillConflicts(catalog) });
}

export const API_ROUTES: readonly ApiRoute[] = [
  {
    method: "GET",
    pattern: /^\/status$/,
    handle: (_q, res, deps, m) => statusRoute(res, deps, m),
  },
  {
    method: "GET",
    pattern: /^\/metrics\/kpi\/([^/]+)$/,
    handle: (_q, res, deps, m) => kpiRoute(res, deps, m),
  },
  {
    method: "GET",
    pattern: /^\/metrics\/series$/,
    handle: (_q, res, d, m) =>
      sendJson(
        res,
        HTTP_STATUS.OK,
        buildSeries(metricSources(d), parseWindow(m.query)),
      ),
  },
  {
    method: "GET",
    pattern: /^\/metrics\/top-tools$/,
    handle: (_q, res, d, m) =>
      sendJson(
        res,
        HTTP_STATUS.OK,
        buildTopTools(
          metricSources(d),
          parseWindow(m.query),
          parseLimit(m.query, DEFAULT_TOP_LIMIT),
        ),
      ),
  },
  {
    method: "GET",
    pattern: /^\/metrics\/allowed$/,
    handle: (_q, res, d, m) =>
      sendJson(
        res,
        HTTP_STATUS.OK,
        buildAllowed(metricSources(d), parseWindow(m.query)),
      ),
  },
  {
    method: "GET",
    pattern: /^\/metrics\/usage$/,
    handle: (_q, res, deps, m) => usageRoute(res, deps, m),
  },
  {
    method: "GET",
    pattern: /^\/activity$/,
    handle: (_q, res, d, m) =>
      sendJson(
        res,
        HTTP_STATUS.OK,
        queryActivity(activityRecords(d), parseActivityQuery(m.query)),
      ),
  },
  {
    method: "GET",
    pattern: /^\/activity\/export$/,
    handle: (_q, res, d, m) =>
      sendJson(
        res,
        HTTP_STATUS.OK,
        queryActivity(activityRecords(d), parseActivityExportQuery(m.query)),
      ),
  },
  {
    method: "GET",
    pattern: /^\/activity\/([^/]+)$/,
    handle: (_q, res, deps, m) => activityDetailRoute(res, deps, m),
  },
  {
    method: "GET",
    pattern: /^\/changes$/,
    handle: (_q, res, deps, m) => listChangesRoute(res, deps, m),
  },
  {
    method: "GET",
    pattern: /^\/changes\/([^/]+)$/,
    handle: (_q, res, deps, m) => changeDetailRoute(res, deps, m),
  },
  {
    method: "GET",
    pattern: /^\/changes\/([^/]+)\/undo-preview$/,
    handle: (_q, res, deps, m) => undoPreviewRoute(res, deps, m),
  },
  {
    method: "POST",
    pattern: /^\/changes\/([^/]+)\/undo$/,
    handle: changeActionRoute("undo", "undone"),
  },
  {
    method: "POST",
    pattern: /^\/changes\/([^/]+)\/redo$/,
    handle: changeActionRoute("redo", "redone"),
  },
  {
    method: "DELETE",
    pattern: /^\/conversations$/,
    handle: (_q, res, deps, m) => deleteOwnerConversationsRoute(res, deps, m),
  },
  {
    method: "GET",
    pattern: /^\/skills$/,
    isStandalone: true,
    handle: (_q, res, deps, m) => skillsRoute(res, deps, m),
  },
  {
    method: "GET",
    pattern: /^\/skills\/conflicts$/,
    isStandalone: true,
    handle: (_q, res, _d, m) => conflictsRoute(res, m),
  },
];
