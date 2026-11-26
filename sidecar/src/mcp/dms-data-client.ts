import { z } from "zod";
import {
  DATA_RELAY_LOG_PREFIX,
  DATA_RELAY_TIMEOUT_MS,
  DMS_MCP_ROUTE_PATH,
  MCP_SESSION_HEADER,
} from "../constants/analyst.js";
import type { JsonValue } from "../protocol/json.js";
import type { McpToolResult } from "./define-tool.js";

/** Calls `/dms/mcp`'s data tools as the member a token names. */
export interface DmsDataClient {
  callTool(
    name: string,
    args: Record<string, JsonValue | undefined>,
    caller: { token: string; sessionId: string },
  ): Promise<McpToolResult>;
}

export interface DmsDataClientOptions {
  backendBaseUrl: string;
  fetchImpl?: typeof fetch;
  logger?: Pick<Console, "warn">;
}

const ToolResultSchema = z.object({
  content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
  isError: z.boolean().optional(),
});
const RpcAnswerSchema = z.union([
  z.object({ result: ToolResultSchema }),
  z.object({ error: z.object({ message: z.string() }) }),
]);

function failure(code: string, detail: string): McpToolResult {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({ ok: false, error: { code, detail } }),
      },
    ],
    isError: true,
  };
}

/**
 * Relays one tool call to the DMS's own `/dms/mcp`, with the member token
 * the backend issued for the user who asked. The DMS runs the tool as that
 * user, in their tenant, with their roles: the sidecar asserts nothing.
 */
export function createDmsDataClient(opts: DmsDataClientOptions): DmsDataClient {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const logger = opts.logger ?? console;
  const url = `${opts.backendBaseUrl.replace(/\/$/, "")}${DMS_MCP_ROUTE_PATH}`;
  let nextId = 1;
  return {
    async callTool(name, args, caller) {
      try {
        const response = await fetchImpl(url, {
          method: "POST",
          headers: {
            authorization: `Bearer ${caller.token}`,
            "content-type": "application/json",
            [MCP_SESSION_HEADER]: caller.sessionId,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: nextId++,
            method: "tools/call",
            params: { name, arguments: args },
          }),
          signal: AbortSignal.timeout(DATA_RELAY_TIMEOUT_MS),
        });
        if (!response.ok) {
          return failure(
            "dms_refused",
            `The DMS refused the call (${response.status}): the user's sign-in may have ended.`,
          );
        }
        const answer = RpcAnswerSchema.safeParse(await response.json());
        if (!answer.success) {
          return failure(
            "bad_answer",
            "The DMS answered something unreadable.",
          );
        }
        if ("error" in answer.data) {
          return failure("dms_refused", answer.data.error.message);
        }
        return answer.data.result;
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        logger.warn(`${DATA_RELAY_LOG_PREFIX} ${name} failed (${reason})`);
        return failure("request_failed", reason);
      }
    },
  };
}
