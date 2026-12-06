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

/** Where the DMS serves its MCP tools, under the backend's origin. */
export const DMS_MCP_ROUTE_PATH = "/dms/mcp";
/** The header naming the MCP session a call belongs to: the conversation. */
export const MCP_SESSION_HEADER = "mcp-session-id";
/** How long one data tool call to `/dms/mcp` may take before it is abandoned. */
export const DATA_RELAY_TIMEOUT_MS = 60_000;
export const DATA_RELAY_LOG_PREFIX = "[dms-assistant analyst]";

/** The most rows one data_read_rows call returns, as `/dms/mcp` caps it. */
export const DATA_ROW_CAP = 20;
/** The most rows one conversation's datasets hold together, as `/dms/mcp` caps it. */
export const DATASET_ROW_CAP = 50_000;
export const DATASET_NAME_PATTERN = /^[a-z][A-Za-z0-9_]{0,63}$/;

export const DATA_LIST_PAGES_DESCRIPTION =
  "Lists the pages of the dashboard the user may open, each with its path, title and description. Titles starting with `$` are translation keys: read them as the words they name.";
export const DATA_DESCRIBE_PAGE_DESCRIPTION =
  "Lists the tables a page shows the user, each with its id, whether it can be searched, and its columns: the field, header, type, whether it can be sorted, and the filter modes it accepts. `hasArchive` marks a table that keeps archived rows apart, and `canViewArchived` whether the user may read them. `followsPeriod` marks a table whose rows follow a period picked on the page: the data tools read its default period, so say so.";
export const DATA_READ_ROWS_DESCRIPTION = `Shows the user rows they asked to see, exactly as they see them on that page: only its columns, and only the rows the user may list. Every row it returns leaves the DMS for the AI provider: call it only when the user asks to see specific rows, never to explore a table, look at examples, count, sum or average. For anything computed, load the rows with ${ANALYST_LOAD_TOOL_NAME} and compute with ${ANALYST_COMPUTE_TOOL_NAME} instead; ${ANALYST_DESCRIBE_PAGE_TOOL_NAME} and ${ANALYST_LOAD_TOOL_NAME} already give a table's columns and types. Filter with \`filters\` ({ field, mode, value } using a mode the column accepts), search with \`search\`, sort on a sortable column; a filter, search or sort the table does not serve is refused. On a table with \`hasArchive\`, \`archived: "archived"\` reads the archived rows instead of the active ones. Up to ${DATA_ROW_CAP} rows per call, paged from \`offset\`; \`total\` is the number of matching rows.`;
export const DATA_LOAD_DESCRIPTION = `Loads the rows of one table, exactly as ${ANALYST_READ_ROWS_TOOL_NAME} reads them, into a dataset named \`name\` that ${ANALYST_COMPUTE_TOOL_NAME} scripts can use; loading a name again replaces that dataset. Filter, search, sort and pick \`archived\` rows as in ${ANALYST_READ_ROWS_TOOL_NAME}; \`limit\` caps the rows loaded. The rows stay in the DMS and are never shown: the answer gives the row count, the matching \`total\`, and each column's field, its DMS \`type\` and the JSON \`valueTypes\` its values hold, which is what a ${ANALYST_COMPUTE_TOOL_NAME} script needs. This conversation's datasets hold at most ${DATASET_ROW_CAP} rows together, and a dataset unused for a while may be dropped to free memory: a script then fails naming it, and it must be loaded again. When \`isPartial\` is true the dataset does not hold every matching row: say what the answer covers, or narrow the load.`;
export const DATA_COMPUTE_DESCRIPTION = `Runs JavaScript over the datasets loaded with ${ANALYST_LOAD_TOOL_NAME} and returns its result. \`code\` is the body of an async function: end it with \`return <value>\`; the value is returned as JSON, at most 20000 characters, and leaves the DMS for the AI provider. Return the answer itself: an aggregate (a count, a sum, a grouping, a top few), or only the rows the user asked to see. Never return a whole dataset, nor rows to read or explore yourself: compute what you need in the script. Each dataset is a global array of plain row objects under its name, and \`datasets\` maps every name to its array; each run starts from a fresh copy. Pure computation only: no network, files, modules, timers or console. Limits: 5 s, 256 MB. Never paste data into the script: load it.`;

/**
 * Why an ACP agent cannot run Analyst: only Claude Code and Codex start with
 * no built-in tool, and an ACP agent's own tools read the project's files.
 */
export const ANALYST_NATIVE_ONLY_REASON =
  "Analyst runs on Claude Code or Codex only. Pick one of them in the assistant's settings.";
