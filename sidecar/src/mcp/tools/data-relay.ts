import { z } from "zod";
import {
  ANALYST_COMPUTE_TOOL_NAME,
  ANALYST_DESCRIBE_PAGE_TOOL_NAME,
  ANALYST_LIST_PAGES_TOOL_NAME,
  ANALYST_LOAD_TOOL_NAME,
  ANALYST_READ_ROWS_TOOL_NAME,
  DATA_COMPUTE_DESCRIPTION,
  DATA_DESCRIBE_PAGE_DESCRIPTION,
  DATA_LIST_PAGES_DESCRIPTION,
  DATA_LOAD_DESCRIPTION,
  DATA_READ_ROWS_DESCRIPTION,
  DATA_ROW_CAP,
  DATASET_NAME_PATTERN,
  DATASET_ROW_CAP,
} from "../../constants/analyst.js";
import type { JsonValue } from "../../protocol/json.js";
import type { DmsDataClient } from "../dms-data-client.js";
import {
  type AnyMcpToolDefinition,
  defineTool,
  type McpToolResult,
} from "../define-tool.js";
import type { TurnAsker } from "../types.js";

export interface DataRelayDeps {
  client: DmsDataClient;
  conversationId: string;
  /** Who asked for the running turn, with the member token they read data with. */
  currentAsker: () => TurnAsker | undefined;
}

const NO_TOKEN_ANSWER: McpToolResult = {
  content: [
    {
      type: "text",
      text: JSON.stringify({
        ok: false,
        error: {
          code: "no_user",
          detail: "No signed-in user's data access is attached to this turn.",
        },
      }),
    },
  ],
  isError: true,
};

const PAGE = z
  .string()
  .describe(
    `A page path from ${ANALYST_LIST_PAGES_TOOL_NAME}, e.g. \`/sales/orders\`.`,
  );
const TABLE = z
  .string()
  .describe(`A table id from ${ANALYST_DESCRIBE_PAGE_TOOL_NAME}.`);
const FILTER = z.object({
  field: z.string(),
  mode: z.string().describe("One of the filter modes the column accepts."),
  value: z.string().optional(),
});
const ROWS_SELECTION = {
  page: PAGE,
  table: TABLE,
  filters: z.array(FILTER).optional(),
  search: z.string().optional(),
  sortField: z.string().optional(),
  sortDirection: z.enum(["asc", "desc"]).optional(),
  archived: z
    .enum(["active", "archived"])
    .optional()
    .describe(
      "On a table with `hasArchive`: `active` (the default) or `archived` rows, never both.",
    ),
};
const DATASET_NAME = z
  .string()
  .regex(DATASET_NAME_PATTERN)
  .describe(
    `The dataset's name, the global it is under in ${ANALYST_COMPUTE_TOOL_NAME} scripts: a lowercase letter, then letters, digits or \`_\`.`,
  );

/**
 * Analyst's data tools: each call goes to the DMS's `/dms/mcp` with the member
 * token of the user who asked for the turn, and the DMS answers what that user
 * may see. The conversation is the MCP session, so its datasets stay its own.
 */
export function buildDataRelayTools(
  deps: DataRelayDeps,
): AnyMcpToolDefinition[] {
  const relay = async (
    name: string,
    args: Record<string, JsonValue | undefined>,
  ): Promise<McpToolResult> => {
    const token = deps.currentAsker()?.memberToken;
    if (token === undefined) return NO_TOKEN_ANSWER;
    return deps.client.callTool(name, args, {
      token,
      sessionId: deps.conversationId,
    });
  };
  return [
    defineTool(
      ANALYST_LIST_PAGES_TOOL_NAME,
      DATA_LIST_PAGES_DESCRIPTION,
      {},
      () => relay(ANALYST_LIST_PAGES_TOOL_NAME, {}),
    ),
    defineTool(
      ANALYST_DESCRIBE_PAGE_TOOL_NAME,
      DATA_DESCRIBE_PAGE_DESCRIPTION,
      { page: PAGE },
      (args) => relay(ANALYST_DESCRIBE_PAGE_TOOL_NAME, args),
    ),
    defineTool(
      ANALYST_READ_ROWS_TOOL_NAME,
      DATA_READ_ROWS_DESCRIPTION,
      {
        ...ROWS_SELECTION,
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(DATA_ROW_CAP).optional(),
      },
      (args) => relay(ANALYST_READ_ROWS_TOOL_NAME, args),
    ),
    defineTool(
      ANALYST_LOAD_TOOL_NAME,
      DATA_LOAD_DESCRIPTION,
      {
        name: DATASET_NAME,
        ...ROWS_SELECTION,
        limit: z.number().int().min(1).max(DATASET_ROW_CAP).optional(),
      },
      (args) => relay(ANALYST_LOAD_TOOL_NAME, args),
    ),
    defineTool(
      ANALYST_COMPUTE_TOOL_NAME,
      DATA_COMPUTE_DESCRIPTION,
      {
        code: z
          .string()
          .min(1)
          .describe(
            "The body of an async function over the loaded datasets, ending in `return <value>`.",
          ),
      },
      (args) => relay(ANALYST_COMPUTE_TOOL_NAME, args),
    ),
  ];
}
