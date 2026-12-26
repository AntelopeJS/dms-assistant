/**
 * @fileoverview The tool lexicon's tables: how each tool the chat can show is
 * named, iconised and targeted, and the readers of a call's arguments they use.
 */
import { z } from "zod";
import type { JsonObject, JsonValue } from "../types/json";

export const MCP_PREFIX = /^mcp__[^_]+(?:_[^_]+)*?__/;
const TARGET_SEPARATOR = " · ";
const PATH_SEPARATOR = "/";

/** Where a tool's target comes from in its arguments. */
export type TargetReader = (args: JsonObject) => string;

export interface ToolLexiconEntry {
	/** Key under `dms_assistant.tools.*`. */
	verb: string;
	icon: string;
	target: TargetReader;
	/** Reads only: never changes the project. */
	isReadOnly?: boolean;
}

export interface ToolDescription {
	/** Translation key of the verb, or null for a tool the lexicon lacks. */
	verbKey: string | null;
	/** Readable form of the raw name, used when `verbKey` is null. */
	fallbackVerb: string;
	icon: string;
	target: string;
	isReadOnly: boolean;
}

const ARGUMENTS_SCHEMA: z.ZodType<JsonObject> = z.record(z.string(), z.json());
const TEXT_SCHEMA = z.string();
const TEXT_OR_NUMBER_SCHEMA = z.union([z.string(), z.number()]);

/** The arguments a call carries: an empty set when they are not an object. */
export function argumentsOf(value: JsonValue | undefined): JsonObject {
	const parsed = ARGUMENTS_SCHEMA.safeParse(value);
	return parsed.success ? parsed.data : {};
}

/** An argument of its own, never one the object inherits. */
function memberOf(args: JsonObject, key: string): JsonValue | undefined {
	return Object.hasOwn(args, key) ? args[key] : undefined;
}

export function textOf(value: JsonValue | undefined): string | null {
	const parsed = TEXT_SCHEMA.safeParse(value);
	return parsed.success ? parsed.data : null;
}

function readString(args: JsonObject, key: string): string {
	const parsed = TEXT_OR_NUMBER_SCHEMA.safeParse(memberOf(args, key));
	return parsed.success ? String(parsed.data).trim() : "";
}

export function firstOf(...keys: string[]): TargetReader {
	return (args) =>
		keys.map((key) => readString(args, key)).find((v) => v !== "") ?? "";
}

export function baseName(path: string): string {
	const trimmed = path.replace(/\/+$/, "");
	return trimmed.split(PATH_SEPARATOR).at(-1) ?? trimmed;
}

export function quote(value: string): string {
	const text = value.trim();
	return text === "" ? "" : `“${text}”`;
}

function joined(...readers: TargetReader[]): TargetReader {
	return (args) =>
		readers
			.map((read) => read(args))
			.filter((part) => part !== "")
			.join(TARGET_SEPARATOR);
}

export function hostAndPath(value: string): string {
	const url = value.trim();
	try {
		const parsed = new URL(url);
		return `${parsed.host}${parsed.pathname === PATH_SEPARATOR ? "" : parsed.pathname}`;
	} catch {
		return url;
	}
}

function countOf(key: string): TargetReader {
	return (args) => {
		const value = memberOf(args, key);
		return Array.isArray(value) ? String(value.length) : "";
	};
}

function nested(key: string, inner: string): TargetReader {
	return (args) => readString(argumentsOf(memberOf(args, key)), inner);
}

export const none: TargetReader = () => "";

const TOOL_QUERY_PREFIX = /^select:/;
const TOOL_LIST_SEPARATOR = ",";

/** "select:mcp__dms-assistant__list_pages,…" → "list_pages, …". */
export function toolQuery(query: string): string {
	return query
		.trim()
		.replace(TOOL_QUERY_PREFIX, "")
		.split(TOOL_LIST_SEPARATOR)
		.map((name) => name.trim().replace(MCP_PREFIX, ""))
		.join(", ");
}

export const ICONS = {
	READ: "i-ph-file-text",
	EDIT: "i-ph-pencil-simple-line",
	COMMAND: "i-ph-terminal-window",
	SEARCH: "i-ph-magnifying-glass",
	FOLDER: "i-ph-folder-simple",
	WEB: "i-ph-globe",
	STEPS: "i-ph-list-checks",
	DELEGATE: "i-ph-robot",
	ASK: "i-ph-question",
	PAGE: "i-ph-tree-structure",
	BLOCK: "i-ph-squares-four",
	DATA: "i-ph-database",
	CHECK: "i-ph-shield-check",
	OPEN: "i-ph-arrow-square-out",
	BROWSER: "i-ph-browser",
	CREATE_PAGE: "i-ph-folder-simple-plus",
	DELETE: "i-ph-trash",
	TABLE: "i-ph-table",
	FIELD: "i-ph-textbox",
	LOGS: "i-ph-scroll",
	SKILL: "i-ph-books",
	PLAN: "i-ph-list-checks",
	REFRESH: "i-ph-arrows-clockwise",
	CATEGORY: "i-ph-folders",
	DESIGN: "i-ph-palette",
	DESIGN_EDIT: "i-ph-paint-brush",
	CONNECTION_ACCESS: "i-ph-lock-simple",
	FRONTEND_LAYER: "i-ph-stack",
	MODULES: "i-ph-puzzle-piece",
	INSTALL: "i-ph-package",
	PDF: "i-ph-file-pdf",
	COMPONENT: "i-ph-cube",
	LINK: "i-ph-link",
	ANNOTATION: "i-ph-chat-circle-text",
	RESOLVE: "i-ph-check-circle",
	MOCKUP_FROM_PAGE: "i-ph-blueprint",
	MOCKUP_EDIT: "i-ph-note-pencil",
	MOCKUP_WRITE: "i-ph-pencil-ruler",
	MOCKUP_BUILD: "i-ph-hammer",
	MOCKUP_BUILD_REPORT: "i-ph-megaphone",
} as const;

/** A tool that only reads: it never changes the project. */
export function readOnly(
	verb: string,
	icon: string,
	target: TargetReader,
): ToolLexiconEntry {
	return { verb, icon, target, isReadOnly: true };
}

/** A tool that changes the project, or may. */
export function changing(
	verb: string,
	icon: string,
	target: TargetReader,
): ToolLexiconEntry {
	return { verb, icon, target };
}

/** Every verb an item type draws as, by the kind of change it makes. */
export const ITEM_VERBS = {
	READ_FILE: "read_file",
	WRITE_FILE: "write_file",
	EDIT_FILE: "edit_file",
	EDIT_NOTEBOOK: "edit_notebook",
	RUN_COMMAND: "run_command",
	FIND_FILES: "find_files",
	SEARCH_CODE: "search_code",
	LIST_FOLDER: "list_folder",
	FETCH_URL: "fetch_url",
	SEARCH_WEB: "search_web",
	UPDATE_STEPS: "update_steps",
	DELEGATE: "delegate",
	PROPOSE_PLAN: "propose_plan",
	USE_SKILL: "use_skill",
	SEARCH_TOOLS: "search_tools",
} as const;

const ASSISTANT_TOOLS = {
	get_current_page: readOnly("read_current_page", ICONS.BROWSER, none),
	navigate_to_page: readOnly("open_page", ICONS.OPEN, firstOf("path")),
	find_pages_using: readOnly(
		"find_pages",
		ICONS.SEARCH,
		firstOf("component", "query", "name"),
	),
	list_pages: readOnly("list_pages", ICONS.PAGE, none),
	ask_user: readOnly("ask_you", ICONS.ASK, countOf("questions")),
	load_skill: readOnly("read_skill_file", ICONS.SKILL, firstOf("file")),
	typecheck: readOnly("typecheck", ICONS.CHECK, none),
	query_logs: readOnly(
		"read_logs",
		ICONS.LOGS,
		firstOf("query", "search", "level"),
	),
	database_connections: readOnly("list_databases", ICONS.DATA, none),
	database_relations: readOnly(
		"list_relations",
		ICONS.DATA,
		firstOf("connection"),
	),
	database_describe: readOnly(
		"describe_relations",
		ICONS.TABLE,
		countOf("relations"),
	),
	database_project: readOnly(
		"read_database_setup",
		ICONS.DATA,
		firstOf("connection", "engine"),
	),
	mockup_read_spec: readOnly("read_mockup", ICONS.PAGE, firstOf("mockup")),
	database_profile: readOnly(
		"profile_relation",
		ICONS.TABLE,
		firstOf("relation", "connection"),
	),
};

const BUILDER_TOOLS = {
	builder_catalog: readOnly("browse_blocks", ICONS.BLOCK, none),
	builder_list_pages: readOnly("list_pages", ICONS.PAGE, none),
	builder_page_structure: readOnly("read_page", ICONS.PAGE, firstOf("pageRef")),
	builder_create_page: changing(
		"create_page",
		ICONS.CREATE_PAGE,
		firstOf("displayName", "name"),
	),
	builder_configure_page: changing(
		"configure_page",
		ICONS.PAGE,
		firstOf("pageRef"),
	),
	builder_delete_page: changing(
		"delete_page",
		ICONS.DELETE,
		firstOf("pageRef"),
	),
	builder_add_block: changing(
		"add_block",
		ICONS.BLOCK,
		joined(firstOf("name"), firstOf("type")),
	),
	builder_configure_block: changing(
		"configure_block",
		ICONS.BLOCK,
		firstOf("path"),
	),
	builder_compose_page: changing(
		"compose_page",
		ICONS.BLOCK,
		firstOf("pageRef"),
	),
	builder_configure_table_view: changing(
		"configure_table_view",
		ICONS.BLOCK,
		firstOf("pageRef"),
	),
	builder_move_block: changing("move_block", ICONS.BLOCK, firstOf("path")),
	builder_remove_block: changing("remove_block", ICONS.BLOCK, firstOf("path")),
	builder_create_category: changing(
		"create_category",
		ICONS.CATEGORY,
		firstOf("displayName", "name"),
	),
	builder_configure_category: changing(
		"configure_category",
		ICONS.CATEGORY,
		firstOf("ref"),
	),
	builder_delete_category: changing(
		"delete_category",
		ICONS.DELETE,
		firstOf("ref"),
	),
	builder_refresh: readOnly(
		"refresh_builder",
		ICONS.REFRESH,
		firstOf("pageRef"),
	),
	builder_list_resources: readOnly("list_tables", ICONS.TABLE, none),
	builder_resource_structure: readOnly(
		"read_table",
		ICONS.TABLE,
		firstOf("ref"),
	),
	builder_configure_project: changing("configure_project", ICONS.DATA, none),
	builder_map_resources: changing(
		"map_tables",
		ICONS.TABLE,
		firstOf("connection", "module"),
	),
	builder_mapping: readOnly(
		"read_mapping",
		ICONS.TABLE,
		firstOf("connection", "module"),
	),
	builder_analyse_database: readOnly(
		"analyse_database",
		ICONS.TABLE,
		firstOf("connection", "job"),
	),
	builder_create_resource: changing(
		"create_table",
		ICONS.TABLE,
		firstOf("displayName", "name"),
	),
	builder_delete_resource: changing(
		"delete_table",
		ICONS.DELETE,
		firstOf("ref"),
	),
	builder_add_field: changing(
		"add_field",
		ICONS.FIELD,
		joined(firstOf("ref"), nested("field", "name")),
	),
	builder_configure_field: changing(
		"configure_field",
		ICONS.FIELD,
		firstOf("path"),
	),
	builder_configure_column_groups: changing(
		"configure_column_groups",
		ICONS.FIELD,
		firstOf("resource"),
	),
	builder_set_connection_access: changing(
		"set_connection_access",
		ICONS.CONNECTION_ACCESS,
		firstOf("connection"),
	),
	mockup_apply_to_page: changing(
		"apply_mockup",
		ICONS.PAGE,
		firstOf("mockup", "page"),
	),
	builder_remove_field: changing("remove_field", ICONS.FIELD, firstOf("path")),
	builder_query_templates: readOnly(
		"browse_queries",
		ICONS.DATA,
		firstOf("resourceType"),
	),
	builder_add_query: changing("add_query", ICONS.DATA, firstOf("name")),
	builder_preview_query: readOnly("preview_query", ICONS.DATA, firstOf("name")),
	builder_configure_query: changing(
		"configure_query",
		ICONS.DATA,
		firstOf("path", "name"),
	),
	builder_remove_query: changing(
		"remove_query",
		ICONS.DATA,
		firstOf("path", "name"),
	),
};

/** Tools of the DMS's own development MCP server. */
const DMS_TOOLS = {
	page_verify: readOnly("verify_page", ICONS.CHECK, firstOf("page")),
	page_verify_submit: changing(
		"verify_page_submit",
		ICONS.CHECK,
		firstOf("page"),
	),
	design_get: readOnly("read_design", ICONS.DESIGN, firstOf("mockup")),
	design_update: changing(
		"update_design",
		ICONS.DESIGN_EDIT,
		firstOf("mockup"),
	),
	builder_create_frontend_layer: changing(
		"create_frontend_layer",
		ICONS.FRONTEND_LAYER,
		none,
	),
	mockup_module_catalog: readOnly("browse_modules", ICONS.MODULES, none),
	mockup_install_modules: changing(
		"install_modules",
		ICONS.INSTALL,
		firstOf("mockup"),
	),
	mockup_export_pdf: changing("export_mockup_pdf", ICONS.PDF, firstOf("name")),
	mockup_convert_to_component: changing(
		"convert_to_component",
		ICONS.COMPONENT,
		joined(firstOf("mockup"), firstOf("name")),
	),
	mockup_link_component: changing(
		"link_component",
		ICONS.LINK,
		joined(firstOf("mockup"), firstOf("component")),
	),
	mockup_annotations: readOnly(
		"read_annotations",
		ICONS.ANNOTATION,
		firstOf("mockup"),
	),
	mockup_from_page: changing(
		"mock_up_page",
		ICONS.MOCKUP_FROM_PAGE,
		firstOf("pageRef"),
	),
	mockup_patch_spec: changing(
		"patch_mockup",
		ICONS.MOCKUP_EDIT,
		firstOf("mockup"),
	),
	mockup_resolve_annotation: changing(
		"resolve_annotation",
		ICONS.RESOLVE,
		firstOf("mockup"),
	),
	mockup_write_spec: changing(
		"write_mockup",
		ICONS.MOCKUP_WRITE,
		firstOf("mockup"),
	),
	mockup_build_run: readOnly(
		"read_mockup_build",
		ICONS.MOCKUP_BUILD,
		firstOf("mockup"),
	),
	mockup_report_build: changing(
		"report_mockup_build",
		ICONS.MOCKUP_BUILD_REPORT,
		firstOf("mockup"),
	),
};

export const LEXICON: ReadonlyMap<string, ToolLexiconEntry> = new Map(
	Object.entries({
		...ASSISTANT_TOOLS,
		...BUILDER_TOOLS,
		...DMS_TOOLS,
	}),
);
