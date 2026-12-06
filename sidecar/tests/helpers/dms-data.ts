import type { DmsDataClient } from "../../src/mcp/dms-data-client.js";

/** A relay to `/dms/mcp` that never reaches one: every call is refused. */
export const INERT_DMS_DATA: DmsDataClient = {
  callTool: async () => ({
    content: [{ type: "text", text: '{"ok":false}' }],
    isError: true,
  }),
};
