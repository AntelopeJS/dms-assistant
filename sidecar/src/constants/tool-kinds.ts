import {
  type BUILDER_TOOL_NAMES,
  type MOCKUP_TOOL_NAMES,
  PAGE_VERIFY_SUBMIT_TOOL_NAME,
  PAGE_VERIFY_TOOL_NAME,
} from "./builder.js";
import { DATABASE_TOOL_NAMES } from "./database.js";
import { QUERY_LOGS_TOOL_NAME } from "./logs.js";
import { GET_CURRENT_PAGE_TOOL_NAME, NAVIGATE_TOOL_NAME } from "./mcp.js";
import { FIND_PAGES_TOOL_NAME, LIST_PAGES_TOOL_NAME } from "./pages.js";
import { TYPECHECK_TOOL_NAME } from "./typecheck.js";

type BuilderToolKind = "read" | "change" | "deletion" | "blockRemoval";

/**
 * A mockup tool is only ever a read or a change: a mockup keeps its own undo
 * and history, so removing its blocks or pages never always-asks.
 */
type MockupToolKind = Extract<BuilderToolKind, "read" | "change">;

const PROJECT_BUILDER_TOOL_KINDS = {
  builder_catalog: "read",
  builder_list_pages: "read",
  builder_page_structure: "read",
  builder_create_page: "change",
  builder_configure_page: "change",
  builder_delete_page: "deletion",
  builder_add_block: "change",
  builder_compose_page: "change",
  builder_configure_block: "change",
  builder_configure_table_view: "change",
  builder_move_block: "blockRemoval",
  builder_remove_block: "blockRemoval",
  builder_create_category: "change",
  builder_configure_category: "change",
  builder_delete_category: "deletion",
  builder_refresh: "read",
  builder_create_resource: "change",
  builder_delete_resource: "deletion",
  builder_list_resources: "read",
  builder_resource_structure: "read",
  builder_add_field: "change",
  builder_configure_field: "change",
  builder_remove_field: "deletion",
  builder_query_templates: "read",
  builder_add_query: "change",
  builder_preview_query: "read",
  builder_configure_query: "change",
  builder_remove_query: "deletion",
  builder_configure_project: "change",
  builder_map_resources: "change",
  builder_analyse_database: "read",
  builder_mapping: "read",
  design_get: "read",
  design_update: "change",
  builder_create_frontend_layer: "change",
  builder_configure_column_groups: "change",
  builder_set_connection_access: "change",
} as const satisfies Record<
  (typeof BUILDER_TOOL_NAMES)[number],
  BuilderToolKind
>;

const MOCKUP_TOOL_KINDS = {
  mockup_annotations: "read",
  mockup_apply_to_page: "change",
  mockup_build_run: "read",
  mockup_convert_to_component: "change",
  mockup_export_pdf: "change",
  mockup_from_page: "change",
  mockup_install_modules: "change",
  mockup_link_component: "change",
  mockup_module_catalog: "read",
  mockup_patch_spec: "change",
  mockup_read_spec: "read",
  mockup_report_build: "change",
  mockup_resolve_annotation: "change",
  mockup_verify: "read",
  mockup_write_spec: "change",
} as const satisfies Record<(typeof MOCKUP_TOOL_NAMES)[number], MockupToolKind>;

const BUILDER_KIND_ENTRIES: readonly (readonly [string, BuilderToolKind])[] = [
  ...Object.entries(PROJECT_BUILDER_TOOL_KINDS),
  ...Object.entries(MOCKUP_TOOL_KINDS),
  [PAGE_VERIFY_SUBMIT_TOOL_NAME, "change"],
];

function builderToolsOf(
  matches: (kind: BuilderToolKind) => boolean,
): readonly string[] {
  return BUILDER_KIND_ENTRIES.flatMap(([name, kind]) =>
    matches(kind) ? [name] : [],
  );
}

export const BUILDER_READ_TOOL_NAMES = builderToolsOf(
  (kind) => kind === "read",
);
export const BUILDER_DESTRUCTIVE_TOOL_NAMES = builderToolsOf(
  (kind) => kind === "deletion",
);
/** The tools the DMS may refuse until someone confirms the call: it runs an identical repeat. */
export const BUILDER_HELD_TOOL_NAMES: readonly string[] = [
  ...BUILDER_DESTRUCTIVE_TOOL_NAMES,
  "builder_configure_project",
  "builder_map_resources",
  "builder_set_connection_access",
];
export const BUILDER_BLOCK_REMOVAL_TOOL_NAMES = builderToolsOf(
  (kind) => kind === "blockRemoval",
);

/** The tools that read the project or the host, or move the user's tab, never mutate. */
export const PROJECT_READ_TOOL_NAMES: readonly string[] = [
  GET_CURRENT_PAGE_TOOL_NAME,
  NAVIGATE_TOOL_NAME,
  FIND_PAGES_TOOL_NAME,
  LIST_PAGES_TOOL_NAME,
  TYPECHECK_TOOL_NAME,
  QUERY_LOGS_TOOL_NAME,
  PAGE_VERIFY_TOOL_NAME,
  ...DATABASE_TOOL_NAMES,
];

/**
 * The tools that read the running app, so they need every write so far
 * reloaded first: `builder_map_resources` waits for its own reload, and the
 * others look at the page the dev watcher serves.
 */
export const LIVE_READ_TOOL_NAMES: readonly string[] = [
  PAGE_VERIFY_TOOL_NAME,
  PAGE_VERIFY_SUBMIT_TOOL_NAME,
  "mockup_verify",
  "builder_map_resources",
  NAVIGATE_TOOL_NAME,
];

export const BUILDER_MUTATING_TOOL_NAMES = builderToolsOf(
  (kind) => kind !== "read",
);
