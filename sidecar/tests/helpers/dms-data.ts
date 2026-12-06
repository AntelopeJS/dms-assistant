import type { DmsDataClient } from "../../src/mcp/dms-data-client.js";

/** A relay to `/dms/mcp` that never reaches one: it lists no tool and every call is refused. */
export const INERT_DMS_DATA: DmsDataClient = {
  forget: () => undefined,
  listTools: async () => [],
  callTool: async () => ({
    model: {
      content: [{ type: "text", text: '{"ok":false}' }],
      isError: true,
    },
    user: [],
  }),
};
