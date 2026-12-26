export const SIDECAR_BUILDER_FLAG = "--builder-enabled";

/** The builder tools of the DMS MCP server. */
export const BUILDER_TOOL_NAMES = [
  "builder_catalog",
  "builder_list_pages",
  "builder_page_structure",
  "builder_create_page",
  "builder_configure_page",
  "builder_delete_page",
  "builder_add_block",
  "builder_compose_page",
  "builder_configure_block",
  "builder_configure_table_view",
  "builder_move_block",
  "builder_remove_block",
  "builder_create_category",
  "builder_configure_category",
  "builder_delete_category",
  "builder_refresh",
  "builder_create_resource",
  "builder_delete_resource",
  "builder_list_resources",
  "builder_resource_structure",
  "builder_add_field",
  "builder_configure_field",
  "builder_remove_field",
  "builder_query_templates",
  "builder_add_query",
  "builder_preview_query",
  "builder_configure_query",
  "builder_remove_query",
  "builder_configure_project",
  "builder_map_resources",
  "builder_analyse_database",
  "builder_mapping",
  "design_get",
  "design_update",
  "builder_create_frontend_layer",
  "builder_configure_column_groups",
  "builder_set_connection_access",
] as const;

/** The mockup tools of the DMS MCP server. */
export const MOCKUP_TOOL_NAMES = [
  "mockup_annotations",
  "mockup_apply_to_page",
  "mockup_build_run",
  "mockup_convert_to_component",
  "mockup_export_pdf",
  "mockup_from_page",
  "mockup_install_modules",
  "mockup_link_component",
  "mockup_module_catalog",
  "mockup_patch_spec",
  "mockup_read_spec",
  "mockup_report_build",
  "mockup_resolve_annotation",
  "mockup_verify",
  "mockup_write_spec",
] as const;

/**
 * The mockup tools that write a version of the spec. The DMS folds the writes
 * that share a `writeGroup` into one version.
 */
export const MOCKUP_WRITE_TOOL_NAMES = [
  "mockup_convert_to_component",
  "mockup_link_component",
  "mockup_patch_spec",
  "mockup_write_spec",
] as const satisfies readonly (typeof MOCKUP_TOOL_NAMES)[number][];

/** The input field of those tools that names the reply a write belongs to. */
export const MOCKUP_WRITE_GROUP_FIELD = "writeGroup";

export const PAGE_VERIFY_TOOL_NAME = "page_verify";

/** Runs the page check with the writes of the page let through. */
export const PAGE_VERIFY_SUBMIT_TOOL_NAME = "page_verify_submit";

export const SIDECAR_DEVELOPMENT_FLAG = "--development";
