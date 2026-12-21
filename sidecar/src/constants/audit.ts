/**
 * How a tool call came to run (or not). Recorded on every call, it drives the
 * audit log, the Overview's "How actions were allowed" and the approval KPIs.
 * `auto_approved` and `auto_denied` are Claude Code's Auto review deciding
 * without the user, or a request denied in a run nobody attends; `approved`
 * and `denied` are the user's own answers. `scheduled` and `member` are not a
 * call's: they say who ran a saved prompt, its schedule or its member.
 */
export const ALLOWED_BY_VALUES = [
  "read_auto",
  "builder_auto",
  "approved",
  "rule",
  "auto_approved",
  "blocked",
  "denied",
  "auto_denied",
  "expired",
  "scheduled",
  "member",
] as const;
export type AllowedBy = (typeof ALLOWED_BY_VALUES)[number];

/** The ways a saved prompt runs, which no tool call is allowed by. */
export const PROMPT_RUN_ALLOWED_BY = [
  "scheduled",
  "member",
] as const satisfies readonly AllowedBy[];

/**
 * How a tool call ended. `waiting` and `running` are derived by the client.
 * `held` is a call the DMS refused until someone confirms it: it changed
 * nothing, so the metrics leave it out, and the audit lists it only when the
 * person approved it.
 */
export const TOOL_OUTCOMES = [
  "done",
  "failed",
  "denied",
  "blocked",
  "stopped",
  "held",
] as const;
export type ToolOutcome = (typeof TOOL_OUTCOMES)[number];

export const PERMISSION_KINDS = [
  "edit",
  "command",
  "web",
  "destructive",
  "builder",
  "other",
] as const;
export type PermissionKind = (typeof PERMISSION_KINDS)[number];

export const RULE_KINDS = ["file", "directory", "command", "domain"] as const;
export type RuleKind = (typeof RULE_KINDS)[number];

export const CHANGE_SET_STATES = ["applied", "undone"] as const;
export type ChangeSetState = (typeof CHANGE_SET_STATES)[number];

export const TYPECHECK_OUTCOMES = ["passed", "failed", "skipped"] as const;
export type TypecheckOutcome = (typeof TYPECHECK_OUTCOMES)[number];

export const CHANGE_FILE_STATUSES = ["added", "modified", "deleted"] as const;
export type ChangeFileStatus = (typeof CHANGE_FILE_STATUSES)[number];

const ACTIVITY_RESULTS = [...TOOL_OUTCOMES, "pending", "expired"] as const;
export type ActivityResult = (typeof ACTIVITY_RESULTS)[number];

export const ACTIVITY_CATEGORIES = [
  "changed",
  "asked",
  "denied",
  "failed",
  "held",
  "prompt_runs",
] as const;
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

const TOOL_SOURCES = [
  "builder",
  "project",
  "code",
  "web",
  "assistant",
] as const;
export type ToolSource = (typeof TOOL_SOURCES)[number];
