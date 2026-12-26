import type { PermissionKind, ToolSource } from "../constants/audit.js";
import {
  ASK_USER_TOOL_NAME,
  DMS_MCP_SERVER_KEY,
  MCP_SERVER_KEY,
} from "../constants/mcp.js";
import { LOAD_SKILL_TOOL_NAME } from "../constants/skills.js";
import {
  BUILDER_BLOCK_REMOVAL_TOOL_NAMES,
  BUILDER_DESTRUCTIVE_TOOL_NAMES,
  BUILDER_HELD_TOOL_NAMES,
  BUILDER_MUTATING_TOOL_NAMES,
  BUILDER_READ_TOOL_NAMES,
  LIVE_READ_TOOL_NAMES,
  PROJECT_READ_TOOL_NAMES,
} from "../constants/tool-kinds.js";
import type { ToolItem, ToolItemType } from "../protocol/tool-items.js";

const FIRST_PARTY_SERVERS: readonly string[] = [
  MCP_SERVER_KEY,
  DMS_MCP_SERVER_KEY,
];

/**
 * The tool's own name when the item calls the chat's or the DMS's MCP server;
 * undefined for every other item, a third-party MCP tool included.
 */
export function firstPartyTool(item: ToolItem): string | undefined {
  if (item.type !== "mcp_tool") return undefined;
  return FIRST_PARTY_SERVERS.includes(item.server) ? item.tool : undefined;
}

function callsOneOf(names: readonly string[]): (item: ToolItem) => boolean {
  return (item) => {
    const tool = firstPartyTool(item);
    return tool !== undefined && names.includes(tool);
  };
}

const LISTED_DMS_TOOL_NAMES: readonly string[] = [
  ...BUILDER_READ_TOOL_NAMES,
  ...BUILDER_MUTATING_TOOL_NAMES,
  ...PROJECT_READ_TOOL_NAMES,
  ASK_USER_TOOL_NAME,
];

/**
 * A DMS MCP tool the lists do not name, a tool the DMS added since. The chat
 * cannot tell what it does, so it counts as a change of the project.
 */
function isUnlistedDmsTool(item: ToolItem): boolean {
  return (
    item.type === "mcp_tool" &&
    item.server === DMS_MCP_SERVER_KEY &&
    !LISTED_DMS_TOOL_NAMES.includes(item.tool)
  );
}

const isListedBuilderTool = callsOneOf([
  ...BUILDER_READ_TOOL_NAMES,
  ...BUILDER_MUTATING_TOOL_NAMES,
]);
const isListedMutatingBuilderTool = callsOneOf(BUILDER_MUTATING_TOOL_NAMES);
const isDestructiveBuilderItem = callsOneOf(BUILDER_DESTRUCTIVE_TOOL_NAMES);
const isProjectItem = callsOneOf(PROJECT_READ_TOOL_NAMES);

function isBuilderItem(item: ToolItem): boolean {
  return isListedBuilderTool(item) || isUnlistedDmsTool(item);
}

/** Calls of a Builder tool that change the project, the unlisted DMS tools included. */
export function isMutatingBuilderItem(item: ToolItem): boolean {
  return isListedMutatingBuilderTool(item) || isUnlistedDmsTool(item);
}

const isListedHeldTool = callsOneOf(BUILDER_HELD_TOOL_NAMES);

/** Calls the DMS may hold until someone confirms them, those of a tool the lists do not name included. */
export function mayBeHeld(item: ToolItem): boolean {
  return isListedHeldTool(item) || isUnlistedDmsTool(item);
}

/** Calls that move or remove a block of a page. */
const isBlockRemovalItem = callsOneOf(BUILDER_BLOCK_REMOVAL_TOOL_NAMES);

/** Calls that read the running app: the dev watcher's reloads must have run before they do. */
export const isLiveReadItem = callsOneOf(LIVE_READ_TOOL_NAMES);

/** The items of the agent's own bookkeeping: its steps, skills, sub-agents and plans. */
const ASSISTANT_ITEM_TYPES: readonly ToolItemType[] = [
  "todo",
  "skill",
  "subagent",
  "plan",
];

const READ_ONLY_ITEM_TYPES: readonly ToolItemType[] = [
  "file_read",
  "file_search",
  ...ASSISTANT_ITEM_TYPES,
];

const isAssistantMcpItem = callsOneOf([
  ASK_USER_TOOL_NAME,
  LOAD_SKILL_TOOL_NAME,
]);
const isReadOnlyMcpItem = callsOneOf([
  ...BUILDER_READ_TOOL_NAMES,
  ...PROJECT_READ_TOOL_NAMES,
  ASK_USER_TOOL_NAME,
  LOAD_SKILL_TOOL_NAME,
]);

/** Calls that never change anything, so they never need an approval. */
export function isReadOnlyItem(item: ToolItem): boolean {
  return READ_ONLY_ITEM_TYPES.includes(item.type) || isReadOnlyMcpItem(item);
}

export function isWebItem(item: ToolItem): boolean {
  return item.type === "web_fetch" || item.type === "web_search";
}

/** Calls that may change files: edits, commands and Builder operations. */
export function isMutatingItem(item: ToolItem): boolean {
  return (
    item.type === "file_change" ||
    item.type === "command" ||
    isMutatingBuilderItem(item)
  );
}

/**
 * Whether an auto-allowed MCP call still asks the person: a block removal
 * while the setting says so. The DMS MCP confirms deletions itself, but not
 * a block removal.
 */
export function asksBeforeBlockRemoval(
  item: ToolItem,
  settings: { alwaysAskBlockRemoval: boolean },
): boolean {
  return settings.alwaysAskBlockRemoval && isBlockRemovalItem(item);
}

interface KindMatcher {
  kind: PermissionKind;
  matches: (item: ToolItem) => boolean;
}

/** First match wins: destructive Builder ops before the other Builder ones. */
const KIND_MATCHERS: readonly KindMatcher[] = [
  { kind: "edit", matches: (item) => item.type === "file_change" },
  { kind: "command", matches: (item) => item.type === "command" },
  { kind: "web", matches: isWebItem },
  { kind: "destructive", matches: isDestructiveBuilderItem },
  { kind: "builder", matches: isBuilderItem },
];

export function permissionKindOf(item: ToolItem): PermissionKind {
  return KIND_MATCHERS.find((m) => m.matches(item))?.kind ?? "other";
}

interface SourceMatcher {
  source: ToolSource;
  matches: (item: ToolItem) => boolean;
}

const SOURCE_MATCHERS: readonly SourceMatcher[] = [
  { source: "builder", matches: isBuilderItem },
  { source: "project", matches: isProjectItem },
  { source: "web", matches: isWebItem },
  {
    source: "assistant",
    matches: (item) =>
      ASSISTANT_ITEM_TYPES.includes(item.type) || isAssistantMcpItem(item),
  },
];

/** Where a call comes from, for the Overview's top tools. */
export function toolSourceOf(item: ToolItem): ToolSource {
  return SOURCE_MATCHERS.find((m) => m.matches(item))?.source ?? "code";
}

/** Every path a file change writes, a move's destination included, as the agent gave it. */
export function editedPaths(item: ToolItem): string[] {
  if (item.type !== "file_change") return [];
  return item.changes
    .flatMap((change) =>
      change.movePath === undefined
        ? [change.path]
        : [change.path, change.movePath],
    )
    .filter((path) => path !== "");
}
