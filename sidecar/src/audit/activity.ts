import { createHash } from "node:crypto";
import {
  isMutatingBuilderItem,
  isReadOnlyItem,
  permissionKindOf,
} from "../agent/item-kinds.js";
import type { PendingRequest } from "../agent/permission-bus.js";
import type {
  ActivityCategory,
  ActivityResult,
  AllowedBy,
  ChangeSetState,
  PermissionKind,
} from "../constants/audit.js";
import type { ToolItem } from "../protocol/tool-items.js";
import { toolItemOf, toolItemOfInput } from "../providers/tool-items.js";
import type { ConversationEntry } from "../state/conversations.js";
import {
  type ChangeSetRecord,
  type ConversationOrigin,
  DEFAULT_PROVIDER_NAME,
  type ProviderName,
  type StoredMessage,
} from "../state/types.js";
import { activityTarget, parseArgs } from "./activity-target.js";
import { activityTool } from "./activity-tool.js";

export const UNDO_TOOL_NAME = "UndoChangeSet";
export const REDO_TOOL_NAME = "RedoChangeSet";
/** The tool the row of a saved prompt's run names. */
export const RUN_SAVED_PROMPT_TOOL_NAME = "RunSavedPrompt";

const STATE_CHANGE_TOOL: Partial<Record<ChangeSetState, string>> = {
  undone: UNDO_TOOL_NAME,
  applied: REDO_TOOL_NAME,
};

/** One line of the audit log, as the Activity table shows it. */
export interface ActivityRow {
  id: string;
  timestampMs: number;
  /** What the call does, the same whichever provider made it; the undo and redo rows name their own. */
  tool: string;
  /** What the call does, read from its provider's name and arguments; absent on undo and redo rows. */
  item?: ToolItem;
  target: string;
  agent: ProviderName;
  allowedBy: AllowedBy;
  result: ActivityResult;
  resultDetail?: string;
  changeSetId?: string;
  changeSetNumber?: number;
  conversationId: string;
  conversationTitle: string;
  durationMs?: number;
  isReadOnly: boolean;
  isAutoFix: boolean;
  category: ActivityCategory[];
  added?: number;
  removed?: number;
  expiresAtMs?: number;
}

/** A row plus what its detail drawer and the metrics read. */
export interface ActivityRecord extends ActivityRow {
  kind: PermissionKind;
  isAsked: boolean;
  isAlwaysAsk: boolean;
  args: unknown;
  resultText?: string;
  /** The approval of the call, when the user was asked. */
  permission?: StoredMessage;
  endedAtMs?: number;
}

export interface ActivitySources {
  entries: readonly ConversationEntry[];
  changeSets: readonly ChangeSetRecord[];
  pending: readonly PendingRequest[];
  /** Conversations with a turn running: their open calls are still pending. */
  running: ReadonlySet<string>;
  hostProjectRoot: string;
}

const RESULT_BY_ALLOWED: ReadonlyMap<AllowedBy, ActivityResult> = new Map([
  ["denied", "denied"],
  ["auto_denied", "denied"],
  ["blocked", "blocked"],
  ["expired", "expired"],
]);

const DETAIL_BY_RESULT: Partial<Record<ActivityResult, string>> = {
  blocked: "Blocked by MCP mode",
  expired: "Request expired",
};

const DENIED_RESULTS: readonly ActivityResult[] = [
  "denied",
  "blocked",
  "expired",
];

interface ConversationIndex {
  results: Map<string, StoredMessage>;
  permissions: Map<string, StoredMessage>;
  changeSets: Map<string, ChangeSetRecord>;
}

function indexConversation(
  entry: ConversationEntry,
  changeSets: readonly ChangeSetRecord[],
): ConversationIndex {
  const results = new Map<string, StoredMessage>();
  const permissions = new Map<string, StoredMessage>();
  for (const message of entry.conversation.messages) {
    if (message.callId === undefined) continue;
    if (message.role === "tool_result") results.set(message.callId, message);
    if (message.role === "permission") permissions.set(message.callId, message);
  }
  const ownSets = changeSets.filter((c) => c.conversationId === entry.id);
  return {
    results,
    permissions,
    changeSets: new Map(ownSets.map((c) => [c.id, c])),
  };
}

/**
 * A call no decision was recorded for (still running, or cut short) carries no
 * `allowedBy`: read it off what it does.
 */
function undecidedAllowedBy(item: ToolItem): AllowedBy {
  if (isReadOnlyItem(item)) return "read_auto";
  return isMutatingBuilderItem(item) ? "builder_auto" : "approved";
}

function resultOf(
  result: StoredMessage | undefined,
  allowedBy: AllowedBy,
  isRunning: boolean,
): ActivityResult {
  if (result?.outcome === "held") return "held";
  const decided = RESULT_BY_ALLOWED.get(allowedBy);
  if (decided !== undefined && result?.outcome !== "stopped") return decided;
  if (result === undefined) return isRunning ? "pending" : "stopped";
  if (result.outcome !== undefined) return result.outcome;
  return result.status === "error" ? "failed" : "done";
}

/**
 * Whether the user was shown the request: one denied as `auto_denied` was
 * settled with nobody there to answer it.
 */
function wasAsked(permission: StoredMessage | undefined): boolean {
  return permission !== undefined && permission.allowedBy !== "auto_denied";
}

/**
 * A shell command may or may not have touched the project: only a change set
 * says so. File edits and Builder ops are changes as soon as they succeed.
 */
function isChange(record: ActivityRecord): boolean {
  if (record.result !== "done") return false;
  if (record.changeSetId !== undefined) return true;
  const { item } = record;
  if (item === undefined) return false;
  return item.type === "file_change" || isMutatingBuilderItem(item);
}

function categoriesOf(record: ActivityRecord): ActivityCategory[] {
  const categories: ActivityCategory[] = [];
  if (isChange(record)) categories.push("changed");
  if (record.isAsked) categories.push("asked");
  if (DENIED_RESULTS.includes(record.result)) categories.push("denied");
  if (record.result === "failed") categories.push("failed");
  if (record.result === "held") categories.push("held");
  return categories;
}

function lineCounts(
  record: ActivityRecord,
  changeSet: ChangeSetRecord | undefined,
) {
  const file = changeSet?.files.find((f) => record.target.endsWith(f.path));
  if (file === undefined) return {};
  return { added: file.added, removed: file.removed };
}

function finish(record: ActivityRecord, changeSet?: ChangeSetRecord) {
  const withCounts = { ...record, ...lineCounts(record, changeSet) };
  const detail = record.resultDetail ?? DETAIL_BY_RESULT[record.result];
  return {
    ...withCounts,
    resultDetail: detail,
    category: categoriesOf(withCounts),
  };
}

interface RowInput {
  entry: ConversationEntry;
  index: ConversationIndex;
  sources: ActivitySources;
}

function callRecord(input: RowInput, use: StoredMessage): ActivityRecord {
  const { entry, index } = input;
  const callId = use.callId ?? String(use.timestampMs);
  const toolName = use.toolName ?? "";
  const args = parseArgs(use.content);
  const item = toolItemOf(toolName, args);
  const result = index.results.get(callId);
  const permission = index.permissions.get(callId);
  const allowedBy =
    result?.allowedBy ??
    use.allowedBy ??
    permission?.allowedBy ??
    undecidedAllowedBy(item);
  const changeSetId = result?.changeSetId ?? use.changeSetId;
  const changeSet =
    changeSetId === undefined ? undefined : index.changeSets.get(changeSetId);
  const isRunning = input.sources.running.has(entry.id);
  const record: ActivityRecord = {
    id: `${entry.id}:${callId}`,
    timestampMs: use.timestampMs,
    tool: activityTool(item),
    item,
    target: activityTarget(item, input.sources.hostProjectRoot),
    agent: entry.conversation.provider ?? DEFAULT_PROVIDER_NAME,
    allowedBy,
    result: resultOf(result, allowedBy, isRunning),
    resultDetail: permission?.feedback,
    changeSetId: changeSet?.id,
    changeSetNumber: changeSet?.number,
    conversationId: entry.id,
    conversationTitle: entry.title,
    durationMs:
      result === undefined ? undefined : result.timestampMs - use.timestampMs,
    isReadOnly: allowedBy === "read_auto" || isReadOnlyItem(item),
    isAutoFix: use.isAutoFix === true,
    category: [],
    kind: permissionKindOf(item),
    isAsked: wasAsked(permission),
    isAlwaysAsk: permission?.alwaysAsk === true,
    args,
    resultText: result?.content,
    permission,
    endedAtMs: result?.timestampMs,
  };
  return finish(record, changeSet);
}

function permissionOnlyRecord(input: RowInput, permission: StoredMessage) {
  const { entry } = input;
  const toolName = permission.toolName ?? "";
  const item = toolItemOfInput(toolName, permission.args);
  const allowedBy = permission.allowedBy ?? undecidedAllowedBy(item);
  const record: ActivityRecord = {
    id: `${entry.id}:${permission.requestId === undefined ? (permission.callId ?? permission.timestampMs) : requestKey(permission.requestId)}`,
    timestampMs: permission.requestedAtMs ?? permission.timestampMs,
    tool: activityTool(item),
    item,
    target: activityTarget(item, input.sources.hostProjectRoot),
    agent: entry.conversation.provider ?? DEFAULT_PROVIDER_NAME,
    allowedBy,
    result: RESULT_BY_ALLOWED.get(allowedBy) ?? "done",
    resultDetail: permission.feedback,
    conversationId: entry.id,
    conversationTitle: entry.title,
    isReadOnly: false,
    isAutoFix: false,
    category: [],
    kind: permission.kind ?? permissionKindOf(item),
    isAsked: wasAsked(permission),
    isAlwaysAsk: permission.alwaysAsk === true,
    args: permission.args,
    permission,
  };
  return finish(record);
}

function stateChangeRecords(
  entry: ConversationEntry,
  changeSet: ChangeSetRecord,
): ActivityRecord[] {
  return (changeSet.stateLog ?? []).map((change, position) =>
    finish({
      id: `${entry.id}:${changeSet.id}:${position}`,
      timestampMs: change.atMs,
      tool: STATE_CHANGE_TOOL[change.state] ?? UNDO_TOOL_NAME,
      target: `#${changeSet.number} ${changeSet.title}`,
      agent: changeSet.agent,
      allowedBy: "approved",
      result: "done",
      resultDetail: change.by,
      changeSetId: changeSet.id,
      changeSetNumber: changeSet.number,
      conversationId: entry.id,
      conversationTitle: entry.title,
      isReadOnly: false,
      isAutoFix: changeSet.isAutoFix,
      category: [],
      kind: "other",
      isAsked: false,
      isAlwaysAsk: false,
      args: { changeSetId: changeSet.id },
    }),
  );
}

/**
 * A row key that stands for a permission request without being its id: every
 * owner reads the feed, and the request id itself answers the request.
 */
function requestKey(requestId: string): string {
  const digest = createHash("sha256").update(requestId).digest("hex");
  return `request-${digest.slice(0, 16)}`;
}

/** The row id of a pending request: its call id, else its request key. */
function pendingRowId(conversationId: string, request: PendingRequest): string {
  return `${conversationId}:${request.callId ?? requestKey(request.requestId)}`;
}

function pendingRecord(
  input: RowInput,
  request: PendingRequest,
  existing: ActivityRecord | undefined,
): ActivityRecord {
  const base: ActivityRecord = existing ?? {
    id: pendingRowId(input.entry.id, request),
    timestampMs: request.createdAtMs,
    tool: activityTool(request.item),
    item: request.item,
    target: activityTarget(request.item, input.sources.hostProjectRoot),
    agent: input.entry.conversation.provider ?? DEFAULT_PROVIDER_NAME,
    allowedBy: "approved",
    result: "pending",
    conversationId: input.entry.id,
    conversationTitle: input.entry.title,
    isReadOnly: false,
    isAutoFix: false,
    category: [],
    kind: request.kind,
    isAsked: true,
    isAlwaysAsk: request.alwaysAsk,
    args: request.args,
  };
  return finish({
    ...base,
    result: "pending",
    isAsked: true,
    isAlwaysAsk: request.alwaysAsk,
    expiresAtMs: request.expiresAtMs,
  });
}

const PROMPT_RUN_ALLOWED: Record<ConversationOrigin["kind"], AllowedBy> = {
  scheduled: "scheduled",
  saved: "member",
};

function promptRunResult(
  turn: readonly StoredMessage[],
  isLastTurn: boolean,
  isRunning: boolean,
): ActivityResult {
  if (turn.some((m) => m.role === "error")) return "failed";
  return isLastTurn && isRunning ? "pending" : "done";
}

/**
 * The run of the saved prompt a conversation was started for: one row at its
 * first request, whose result is its first turn's, up to the next request.
 */
function promptRunRecords(input: RowInput): ActivityRecord[] {
  const { entry } = input;
  const { origin, messages } = entry.conversation;
  if (origin === undefined) return [];
  const first = messages.findIndex((m) => m.role === "user");
  const request = messages[first];
  if (request === undefined) return [];
  const next = messages.findIndex((m, i) => i > first && m.role === "user");
  const turn = messages.slice(first + 1, next === -1 ? undefined : next);
  const result = promptRunResult(
    turn,
    next === -1,
    input.sources.running.has(entry.id),
  );
  const error = turn.find((m) => m.role === "error");
  const endedAtMs = result === "pending" ? undefined : turn.at(-1)?.timestampMs;
  const record: ActivityRecord = {
    id: `${entry.id}:prompt-run`,
    timestampMs: request.timestampMs,
    tool: RUN_SAVED_PROMPT_TOOL_NAME,
    target: origin.promptName,
    agent: entry.conversation.provider ?? DEFAULT_PROVIDER_NAME,
    allowedBy: PROMPT_RUN_ALLOWED[origin.kind],
    result,
    resultDetail: error?.content,
    conversationId: entry.id,
    conversationTitle: entry.title,
    durationMs:
      endedAtMs === undefined ? undefined : endedAtMs - request.timestampMs,
    isReadOnly: origin.kind === "scheduled",
    isAutoFix: false,
    category: result === "failed" ? ["prompt_runs", "failed"] : ["prompt_runs"],
    kind: "other",
    isAsked: false,
    isAlwaysAsk: false,
    args: { promptId: origin.promptId },
    endedAtMs,
  };
  return [record];
}

function isLogged(record: ActivityRecord): boolean {
  return record.result !== "held" || record.isAsked;
}

function conversationRecords(input: RowInput): ActivityRecord[] {
  const messages = input.entry.conversation.messages;
  const calls = messages
    .filter((m) => m.role === "tool_use")
    .map((use) => callRecord(input, use))
    .filter(isLogged);
  const callIds = new Set(
    messages.filter((m) => m.role === "tool_use").map((m) => m.callId),
  );
  const orphans = messages
    .filter(
      (m) =>
        m.role === "permission" &&
        (m.callId === undefined || !callIds.has(m.callId)),
    )
    .map((permission) => permissionOnlyRecord(input, permission));
  const undos = [...input.index.changeSets.values()].flatMap((c) =>
    stateChangeRecords(input.entry, c),
  );
  return [...promptRunRecords(input), ...calls, ...orphans, ...undos];
}

function applyPending(
  input: RowInput,
  records: ActivityRecord[],
): ActivityRecord[] {
  const own = input.sources.pending.filter(
    (p) => p.conversationId === input.entry.id,
  );
  const byId = new Map(records.map((r) => [r.id, r]));
  for (const request of own) {
    const id = pendingRowId(input.entry.id, request);
    byId.set(id, pendingRecord(input, request, byId.get(id)));
  }
  return [...byId.values()];
}

/** Every tool call, approval and undo of every conversation, newest first. */
export function buildActivityRecords(
  sources: ActivitySources,
): ActivityRecord[] {
  const records = sources.entries.flatMap((entry) => {
    const input: RowInput = {
      entry,
      index: indexConversation(entry, sources.changeSets),
      sources,
    };
    return applyPending(input, conversationRecords(input));
  });
  return records.sort((a, b) => b.timestampMs - a.timestampMs);
}

const ROW_ONLY_FIELDS: ReadonlyArray<keyof ActivityRecord> = [
  "kind",
  "isAsked",
  "isAlwaysAsk",
  "args",
  "resultText",
  "permission",
  "endedAtMs",
];

export function toActivityRow(record: ActivityRecord): ActivityRow {
  const row = { ...record };
  for (const field of ROW_ONLY_FIELDS) delete row[field];
  return row;
}
