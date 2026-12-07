/**
 * @fileoverview The chat's tool lexicon: every call the agents make, as the
 * provider-neutral item the sidecar describes it with (a command, a file
 * change, an MCP tool of dms-assistant, the Builder or the DMS…), drawn as a
 * translated verb, an icon and a target, so a row reads "Add block · Top
 * customers · TopListCard" rather than a tool name and a JSON blob. No
 * provider's tool name appears here: a call no item type describes is a
 * generic tool, drawn from its name and arguments.
 */
import type { JsonObject, JsonValue } from "../types/json";
import type { ToolItem, ToolItemOf } from "../types/tool-item";
import {
	argumentsOf,
	baseName,
	changing,
	firstOf,
	hostAndPath,
	ICONS,
	ITEM_VERBS,
	LEXICON,
	MCP_PREFIX,
	none,
	quote,
	readOnly,
	textOf,
	type ToolDescription,
	type ToolLexiconEntry,
	toolQuery,
} from "./tool-lexicon-entries.ts";

export type { ToolDescription };

const WORD_BOUNDARY = /([a-z0-9])([A-Z])/g;
const SEPARATORS = /[_\s-]+/g;
const MAX_TARGET_CHARS = 72;
const ELLIPSIS = "…";
const DEFAULT_ICON = "i-ph-wrench";

/** Every verb key the lexicon uses, so the locale files can be checked. */
export const TOOL_VERB_KEYS: readonly string[] = [
	...new Set([
		...Object.values(ITEM_VERBS),
		...[...LEXICON.values()].map((entry) => entry.verb),
	]),
];

/** The tool's own name, without the `mcp__<server>__` an MCP tool carries. */
export function bareToolName(toolName: string): string {
	return toolName.replace(MCP_PREFIX, "");
}

/** "builder_add_block" → "Builder add block", for a tool the lexicon lacks. */
export function readableToolName(toolName: string): string {
	const words = bareToolName(toolName)
		.replace(WORD_BOUNDARY, "$1 $2")
		.replace(SEPARATORS, " ")
		.trim()
		.toLowerCase();
	if (words === "") return toolName;
	return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

function shorten(value: string): string {
	const oneLine = value.replace(/\s+/g, " ").trim();
	if (oneLine.length <= MAX_TARGET_CHARS) return oneLine;
	return `${oneLine.slice(0, MAX_TARGET_CHARS - ELLIPSIS.length)}${ELLIPSIS}`;
}

const GENERIC_TARGET = firstOf(
	"file_path",
	"path",
	"pageRef",
	"ref",
	"name",
	"command",
	"url",
	"query",
	"pattern",
);

function changeVerb(item: ToolItemOf<"file_change">): string {
	switch (item.changes.at(0)?.edit.type) {
		case "write":
			return ITEM_VERBS.WRITE_FILE;
		case "notebook":
			return ITEM_VERBS.EDIT_NOTEBOOK;
		default:
			return ITEM_VERBS.EDIT_FILE;
	}
}

/** What an item that no lexicon table keys draws as; null for the others. */
function builtinEntry(item: ToolItem): ToolLexiconEntry | null {
	switch (item.type) {
		case "file_read":
			return readOnly(ITEM_VERBS.READ_FILE, ICONS.READ, () =>
				baseName(item.path.trim()),
			);
		case "file_change":
			return changing(changeVerb(item), ICONS.EDIT, () =>
				baseName((item.changes.at(0)?.path ?? "").trim()),
			);
		case "command":
			return changing(ITEM_VERBS.RUN_COMMAND, ICONS.COMMAND, () =>
				item.command.trim(),
			);
		case "file_search":
			return searchEntry(item);
		case "web_fetch":
			return changing(ITEM_VERBS.FETCH_URL, ICONS.WEB, () =>
				hostAndPath(item.url),
			);
		case "web_search":
			return readOnly(ITEM_VERBS.SEARCH_WEB, ICONS.WEB, () =>
				quote(item.query),
			);
		case "todo":
			return readOnly(ITEM_VERBS.UPDATE_STEPS, ICONS.STEPS, () =>
				String(item.todos.length),
			);
		case "subagent":
			return changing(ITEM_VERBS.DELEGATE, ICONS.DELEGATE, () =>
				item.description.trim(),
			);
		case "plan":
			return readOnly(ITEM_VERBS.PROPOSE_PLAN, ICONS.PLAN, none);
		case "skill":
			return readOnly(ITEM_VERBS.USE_SKILL, ICONS.SKILL, () =>
				item.name.trim(),
			);
		case "tool_search":
			return readOnly(ITEM_VERBS.SEARCH_TOOLS, ICONS.SEARCH, () =>
				toolQuery(item.query),
			);
		default:
			return null;
	}
}

function searchEntry(item: ToolItemOf<"file_search">): ToolLexiconEntry {
	switch (item.scope) {
		case "names":
			return readOnly(ITEM_VERBS.FIND_FILES, ICONS.SEARCH, () =>
				item.pattern.trim(),
			);
		case "contents":
			return readOnly(ITEM_VERBS.SEARCH_CODE, ICONS.SEARCH, () =>
				quote(item.pattern),
			);
		case "folder":
			return readOnly(ITEM_VERBS.LIST_FOLDER, ICONS.FOLDER, () =>
				item.path.trim(),
			);
	}
}

/** The name and arguments of a call no item type describes further. */
interface NamedCall {
	name: string;
	args: JsonObject;
}

function namedCall(item: ToolItem): NamedCall {
	switch (item.type) {
		case "mcp_tool":
			return { name: item.tool, args: item.args };
		case "tool":
			return { name: item.name, args: item.args };
		default:
			return { name: "", args: {} };
	}
}

/** What a call does and to what, in the lexicon's words. */
export function describeTool(item: ToolItem): ToolDescription {
	const builtin = builtinEntry(item);
	const { name, args } = namedCall(item);
	const entry =
		builtin ?? (item.type === "mcp_tool" ? LEXICON.get(item.tool) : undefined);
	const target = shorten((entry?.target ?? GENERIC_TARGET)(args));
	return {
		verbKey: entry?.verb ?? null,
		fallbackVerb: readableToolName(name),
		icon: entry?.icon ?? DEFAULT_ICON,
		target,
		isReadOnly: entry?.isReadOnly === true,
	};
}

/** The verb of a call, translated, or the readable name of an unknown tool. */
export function toolVerb(
	description: ToolDescription,
	translate: (key: string) => string,
): string {
	if (description.verbKey === null) return description.fallbackVerb;
	return translate(`dms_assistant.tools.${description.verbKey}`);
}

/** One argument of a call, as the expanded row lists it. */
export interface NamedArgument {
	name: string;
	value: string;
}

const MAX_ARGUMENT_CHARS = 240;

function formatArgument(value: JsonValue): string {
	return textOf(value) ?? JSON.stringify(value);
}

/** The call's arguments by name, each value on one readable line. */
export function namedArguments(args: JsonValue | undefined): NamedArgument[] {
	return Object.entries(argumentsOf(args)).map(([name, value]) => {
		const text = formatArgument(value);
		return {
			name,
			value:
				text.length > MAX_ARGUMENT_CHARS
					? `${text.slice(0, MAX_ARGUMENT_CHARS - ELLIPSIS.length)}${ELLIPSIS}`
					: text,
		};
	});
}
