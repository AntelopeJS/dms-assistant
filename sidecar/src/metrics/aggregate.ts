import type { ActivityRecord } from "../audit/activity.js";
import {
  REDO_TOOL_NAME,
  RUN_SAVED_PROMPT_TOOL_NAME,
  UNDO_TOOL_NAME,
} from "../audit/activity.js";
import { toolSourceOf } from "../agent/item-kinds.js";
import {
  ALLOWED_BY_VALUES,
  type AllowedBy,
  PROMPT_RUN_ALLOWED_BY,
  type ToolSource,
} from "../constants/audit.js";
import type { ConversationEntry } from "../state/conversations.js";
import type { ChangeSetRecord } from "../state/types.js";
import type {
  AllowedPayload,
  ChartCardPayload,
  KpiCardPayload,
  KpiMetric,
  MetricWindow,
  NamedSeries,
  SeriesPoint,
  TopToolsPayload,
  UsagePayload,
} from "./types.js";

const MS_PER_DAY = 86_400_000;
const MAX_BUCKETS = 60;
/** Length of the "YYYY-MM-DD" prefix of an ISO timestamp. */
const DAY_KEY_LENGTH = 10;
const PERCENT_ROUNDING = 1000;
const PERCENT_DIVISOR = 10;

/** What every metric is computed from. */
export interface MetricSources {
  records: readonly ActivityRecord[];
  changeSets: readonly ChangeSetRecord[];
  entries: readonly ConversationEntry[];
}

type TimestampSource = (sources: MetricSources) => number[];

const PROMPT_RUN_WAYS: ReadonlySet<AllowedBy> = new Set(PROMPT_RUN_ALLOWED_BY);
const CALL_ALLOWED_BY = ALLOWED_BY_VALUES.filter(
  (id) => !PROMPT_RUN_WAYS.has(id),
);

const UNCOUNTED_TOOLS: readonly string[] = [
  UNDO_TOOL_NAME,
  REDO_TOOL_NAME,
  RUN_SAVED_PROMPT_TOOL_NAME,
];

function countedCalls(sources: MetricSources): ActivityRecord[] {
  return sources.records.filter(
    (r) => !UNCOUNTED_TOOLS.includes(r.tool) && r.result !== "held",
  );
}

function timestampsOf(
  predicate: (record: ActivityRecord) => boolean,
): TimestampSource {
  return (sources) =>
    countedCalls(sources)
      .filter(predicate)
      .map((record) => record.timestampMs);
}

function undoTimestamps(sources: MetricSources): number[] {
  return sources.changeSets.flatMap((changeSet) =>
    (changeSet.stateLog ?? [])
      .filter((change) => change.state === "undone")
      .map((change) => change.atMs),
  );
}

function kpiSource(metric: KpiMetric): TimestampSource {
  switch (metric) {
    case "actions":
      return timestampsOf(() => true);
    case "change-sets":
      return (sources) => sources.changeSets.map((c) => c.createdAtMs);
    case "approved":
      return timestampsOf((r) => r.isAsked && r.allowedBy === "approved");
    case "denied":
      return timestampsOf((r) => r.allowedBy === "denied");
    case "undone":
      return undoTimestamps;
    case "errors":
      return timestampsOf((r) => r.result === "failed");
    case "proposed":
      return timestampsOf((r) => r.isAsked);
  }
}

function inRange(ts: number, fromMs: number, toMs: number): boolean {
  return ts >= fromMs && ts <= toMs;
}

function countIn(timestamps: number[], fromMs: number, toMs: number): number {
  return timestamps.filter((ts) => inRange(ts, fromMs, toMs)).length;
}

/**
 * The share `current` moved against `previous`, in percent. None away from
 * zero: growth from nothing is unbounded, so the card shows no trend rather
 * than a misleading "0.0%" (the DMS `ComparedFigure` convention).
 */
function deltaPercent(current: number, previous: number): number | undefined {
  if (previous === 0) return current === 0 ? 0 : undefined;
  return (
    Math.round(((current - previous) / previous) * PERCENT_ROUNDING) /
    PERCENT_DIVISOR
  );
}

function dayKey(ts: number): string {
  return new Date(ts).toISOString().slice(0, DAY_KEY_LENGTH);
}

/**
 * Inclusive list of UTC day keys ("YYYY-MM-DD") spanning [fromMs, toMs],
 * capped so a huge range never produces an unbounded array.
 */
function dayBuckets(fromMs: number, toMs: number): string[] {
  const startDay = Math.floor(fromMs / MS_PER_DAY);
  const endDay = Math.floor(toMs / MS_PER_DAY);
  const span = Math.max(0, endDay - startDay);
  const step = span >= MAX_BUCKETS ? Math.ceil((span + 1) / MAX_BUCKETS) : 1;
  const keys: string[] = [];
  for (let day = startDay; day <= endDay; day += step) {
    keys.push(dayKey(day * MS_PER_DAY));
  }
  return keys;
}

function dailySums(
  points: ReadonlyArray<readonly [number, number]>,
  fromMs: number,
  toMs: number,
): number[] {
  const buckets = dayBuckets(fromMs, toMs);
  const index = new Map(buckets.map((key, i) => [key, i]));
  const sums = buckets.map(() => 0);
  for (const [ts, amount] of points) {
    if (!inRange(ts, fromMs, toMs)) continue;
    const i = index.get(dayKey(ts));
    if (i !== undefined) sums[i] = (sums[i] ?? 0) + amount;
  }
  return sums;
}

function dailyCounts(timestamps: number[], fromMs: number, toMs: number) {
  return dailySums(
    timestamps.map((ts) => [ts, 1] as const),
    fromMs,
    toMs,
  );
}

interface Comparison {
  previousValue?: number;
  delta?: number;
}

/** The figure of the comparison period and the share moved; none without one. */
function compare(
  timestamps: number[],
  value: number,
  window: MetricWindow,
): Comparison {
  const previous = comparisonWindow(window);
  if (!previous) return {};
  const previousValue = countIn(timestamps, previous.fromMs, previous.toMs);
  const delta = deltaPercent(value, previousValue);
  return delta === undefined ? { previousValue } : { previousValue, delta };
}

/** The comparison window, when the period has one. */
function comparisonWindow(window: MetricWindow): MetricWindow | undefined {
  if (window.compareFromMs === undefined || window.compareToMs === undefined) {
    return undefined;
  }
  return { fromMs: window.compareFromMs, toMs: window.compareToMs };
}

/**
 * The share each row of a breakdown moved against the same row over the
 * comparison window; `undefined` without one, or from zero.
 */
function rowDelta(
  value: number,
  id: string,
  previousCounts: ReadonlyMap<string, number> | undefined,
): Pick<Comparison, "delta"> {
  if (!previousCounts) return {};
  const delta = deltaPercent(value, previousCounts.get(id) ?? 0);
  return delta === undefined ? {} : { delta };
}

function approvalBreakdown(sources: MetricSources, window: MetricWindow) {
  const asked = countedCalls(sources).filter(
    (r) => r.isAsked && inRange(r.timestampMs, window.fromMs, window.toMs),
  );
  return {
    total: asked.length,
    denied: asked.filter((r) => r.allowedBy === "denied").length,
    expired: asked.filter((r) => r.allowedBy === "expired").length,
  };
}

function changeSetTotal(sources: MetricSources, window: MetricWindow) {
  const created = kpiSource("change-sets")(sources);
  return { total: countIn(created, window.fromMs, window.toMs) };
}

/** The totals a KPI's caption is built from, for the metrics that have one. */
const KPI_TOTALS: ReadonlyMap<
  KpiMetric,
  (sources: MetricSources, window: MetricWindow) => Partial<KpiCardPayload>
> = new Map([
  ["approved", approvalBreakdown],
  ["undone", changeSetTotal],
]);

export function buildKpi(
  sources: MetricSources,
  metric: KpiMetric,
  window: MetricWindow,
): KpiCardPayload {
  const timestamps = kpiSource(metric)(sources);
  const value = countIn(timestamps, window.fromMs, window.toMs);
  const payload: KpiCardPayload = {
    value,
    ...compare(timestamps, value, window),
    sparkline: dailyCounts(timestamps, window.fromMs, window.toMs),
  };
  return { ...payload, ...KPI_TOTALS.get(metric)?.(sources, window) };
}

function seriesFrom(
  name: string,
  keys: string[],
  counts: number[],
): NamedSeries {
  const data: SeriesPoint[] = keys.map((x, i) => ({ x, y: counts[i] ?? 0 }));
  return { name, data };
}

function total(counts: readonly number[]): number {
  return counts.reduce((acc, n) => acc + n, 0);
}

export function buildSeries(
  sources: MetricSources,
  window: MetricWindow,
): ChartCardPayload {
  const timestamps = kpiSource("actions")(sources);
  const keys = dayBuckets(window.fromMs, window.toMs);
  const counts = dailyCounts(timestamps, window.fromMs, window.toMs);
  const value = total(counts);
  const payload: ChartCardPayload = {
    value,
    ...compare(timestamps, value, window),
    series: [seriesFrom("Actions", keys, counts)],
  };
  const previous = comparisonWindow(window);
  if (!previous) return payload;
  const compareCounts = dailyCounts(timestamps, previous.fromMs, previous.toMs);
  return {
    ...payload,
    comparisonSeries: [seriesFrom("Comparison", keys, compareCounts)],
  };
}

function inWindow(sources: MetricSources, window: MetricWindow) {
  return countedCalls(sources).filter((r) =>
    inRange(r.timestampMs, window.fromMs, window.toMs),
  );
}

function countBy<T extends string>(
  records: readonly ActivityRecord[],
  key: (record: ActivityRecord) => T,
): Map<T, number> {
  const counts = new Map<T, number>();
  for (const record of records) {
    const id = key(record);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/** The counts of a breakdown over the comparison window, when there is one. */
function countsOver<T extends string>(
  sources: MetricSources,
  window: MetricWindow,
  key: (record: ActivityRecord) => T,
): Map<T, number> | undefined {
  const previous = comparisonWindow(window);
  return previous ? countBy(inWindow(sources, previous), key) : undefined;
}

/** "How actions were allowed": one count per way, plus the deletions line. */
export function buildAllowed(
  sources: MetricSources,
  window: MetricWindow,
): AllowedPayload {
  const records = inWindow(sources, window);
  const counts = countBy(records, (r) => r.allowedBy);
  const previousCounts = countsOver(sources, window, (r) => r.allowedBy);
  const deletions = records.filter((r) => r.kind === "destructive");
  return {
    items: CALL_ALLOWED_BY.map((id) => {
      const value = counts.get(id) ?? 0;
      return { id, value, ...rowDelta(value, id, previousCounts) };
    }),
    deletionsAsked: deletions.filter((r) => r.isAsked).length,
    deletions: deletions.length,
  };
}

function topCounts(
  sources: MetricSources,
  window: MetricWindow,
  limit: number,
): Array<[string, number]> {
  const counts = countBy(inWindow(sources, window), (r) => r.tool);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
}

/**
 * Where each tool comes from, read off the first call of the window that
 * names it: only a call's full name and arguments say what it is, never the
 * bare name the table shows.
 */
function sourcesByTool(
  sources: MetricSources,
  window: MetricWindow,
): Map<string, ToolSource> {
  const byTool = new Map<string, ToolSource>();
  for (const record of inWindow(sources, window)) {
    if (record.item === undefined || byTool.has(record.tool)) continue;
    byTool.set(record.tool, toolSourceOf(record.item));
  }
  return byTool;
}

export function buildTopTools(
  sources: MetricSources,
  window: MetricWindow,
  limit: number,
): TopToolsPayload {
  const previousCounts = countsOver(sources, window, (r) => r.tool);
  const sourceOf = sourcesByTool(sources, window);
  return {
    items: topCounts(sources, window, limit).map(([id, value]) => ({
      id,
      value,
      ...rowDelta(value, id, previousCounts),
      source: sourceOf.get(id) ?? "code",
    })),
  };
}

function conversationTokens(entry: ConversationEntry, window: MetricWindow) {
  return (entry.conversation.usageLog ?? [])
    .filter((u) => inRange(u.timestampMs, window.fromMs, window.toMs))
    .reduce((sum, u) => sum + u.totalTokens, 0);
}

/** Tokens per day over the window, the total, and the costliest chat. */
export function buildUsage(
  sources: MetricSources,
  window: MetricWindow,
): UsagePayload {
  const points = sources.entries.flatMap((entry) =>
    (entry.conversation.usageLog ?? []).map(
      (u) => [u.timestampMs, u.totalTokens] as const,
    ),
  );
  const keys = dayBuckets(window.fromMs, window.toMs);
  const sums = dailySums(points, window.fromMs, window.toMs);
  const perConversation = sources.entries
    .map((entry) => ({
      conversationId: entry.id,
      title: entry.title,
      totalTokens: conversationTokens(entry, window),
    }))
    .filter((c) => c.totalTokens > 0)
    .sort((a, b) => b.totalTokens - a.totalTokens);
  return {
    days: keys.map((day, i) => ({ day, totalTokens: sums[i] ?? 0 })),
    totalTokens: total(sums),
    conversations: perConversation.length,
    top: perConversation[0],
  };
}
