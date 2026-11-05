export const ANALYST_LIST_PAGES_TOOL_NAME = "data_list_pages";
export const ANALYST_DESCRIBE_PAGE_TOOL_NAME = "data_describe_page";
export const ANALYST_READ_ROWS_TOOL_NAME = "data_read_rows";
export const ANALYST_LOAD_TOOL_NAME = "data_load";
export const ANALYST_COMPUTE_TOOL_NAME = "data_compute";
/** The data tools Analyst's prompt names and an Analyst session may call. */
export const ANALYST_TOOL_NAMES = [
  ANALYST_LIST_PAGES_TOOL_NAME,
  ANALYST_DESCRIBE_PAGE_TOOL_NAME,
  ANALYST_READ_ROWS_TOOL_NAME,
  ANALYST_LOAD_TOOL_NAME,
  ANALYST_COMPUTE_TOOL_NAME,
] as const;

export const BUILDER_REFUSED_MESSAGE =
  "Builder is not available here: this conversation can only run in Analyst mode.";
