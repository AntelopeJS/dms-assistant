import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { bareToolName } from "../../agent/tool-items.js";
import { ANALYST_LIST_ACTIONS_TOOL_NAME } from "../../constants/analyst.js";
import type { MemberTokenScope } from "../../protocol/messages.js";
import { type JsonValue, JsonValueSchema } from "../../protocol/json.js";
import type {
  DmsDataClient,
  DmsElicitation,
  DmsElicitationAnswer,
  DmsListedTool,
} from "../dms-data-client.js";
import type { McpToolResult } from "../define-tool.js";
import type { TurnAsker } from "../types.js";

export interface DataToolMirrorDeps {
  client: DmsDataClient;
  conversationId: string;
  /** Who asked for the running turn, with the member token they act with. */
  currentAsker: () => TurnAsker | undefined;
  /** Asks the user who made a call what the DMS asks them while it runs; `callId` is the provider's id for the call, when announced. */
  answerElicitation: (
    request: DmsElicitation,
    asker: TurnAsker,
    callId: string | undefined,
  ) => Promise<DmsElicitationAnswer>;
  /**
   * Called once a call the user confirmed a question of returned without
   * error, with that question: what the DMS asked them, and then did.
   */
  onConfirmedCall?: (request: DmsElicitation) => void;
  /**
   * Shows the user a value the DMS addressed to them alone, which the model
   * never receives; `callId` is the one `claimCallId` gave the call.
   */
  deliverToUser?: (text: string, callId: string | undefined) => void;
  /** The provider's id for a call the handler is about to relay, claimed by tool name and arguments. */
  claimCallId?: (
    toolName: string,
    args: Record<string, JsonValue | undefined>,
  ) => string | undefined;
}

/**
 * The DMS's member tools, served on the conversation's own MCP servers: what
 * `/dms/mcp` lists for the user who asks is what the agent gets, refreshed at
 * the start of each turn, and each call is relayed to the DMS with that
 * user's member token. A tool the DMS stops listing leaves the servers.
 */
export interface DataToolMirror {
  /**
   * Serves the listed tools on a server, now and on each refresh, whether or
   * not it is connected at the time, until the returned function detaches it.
   */
  attach(server: McpServer): () => void;
  /** Lists the DMS's tools again with the current asker's token; keeps the list when the DMS cannot be asked. */
  refresh(): Promise<void>;
  /** The names of the tools served now. */
  names(): string[];
  /** Whether a served tool, by its bare or prefixed name, is one the DMS does not list as read-only. */
  isMemberConfirmed(toolName: string): boolean;
  /**
   * What the member's token must let them do for the tools the DMS serves:
   * write once it lists the action tools, which it does only for a member
   * who may act, and read otherwise. Always read for an asker whose turn may
   * only read: they are served the read-only tools alone.
   */
  neededScope(): MemberTokenScope;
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

const LooseArgsSchema = z.looseObject({});
const ArgsSchema = z.record(z.string(), JsonValueSchema).catch({});

function inputSchemaOf(tool: DmsListedTool): z.ZodObject {
  try {
    const schema = z.fromJSONSchema(tool.inputSchema);
    return schema instanceof z.ZodObject ? schema : LooseArgsSchema;
  } catch {
    return LooseArgsSchema;
  }
}

function sameTool(a: DmsListedTool, b: DmsListedTool): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

type Registered = ReturnType<McpServer["registerTool"]>;

export function createDataToolMirror(deps: DataToolMirrorDeps): DataToolMirror {
  const servers: McpServer[] = [];
  const registered = new Map<McpServer, Map<string, Registered>>();
  let listed: DmsListedTool[] = [];
  let maxScope: MemberTokenScope = "read-write";

  const relay = async (
    name: string,
    args: Record<string, JsonValue | undefined>,
  ): Promise<McpToolResult> => {
    const asker = deps.currentAsker();
    const token = asker?.memberToken;
    if (asker === undefined || token === undefined) return NO_TOKEN_ANSWER;
    const callId = deps.claimCallId?.(name, args);
    let confirmed: DmsElicitation | undefined;
    const answer = await deps.client.callTool(name, args, {
      token,
      sessionId: deps.conversationId,
      onElicitation: async (request) => {
        const answer = await deps.answerElicitation(request, asker, callId);
        if (answer.action === "accept") confirmed = request;
        return answer;
      },
    });
    if (confirmed !== undefined && answer.model.isError !== true) {
      deps.onConfirmedCall?.(confirmed);
    }
    for (const text of answer.user) deps.deliverToUser?.(text, callId);
    return answer.model;
  };

  const register = (server: McpServer, tool: DmsListedTool): Registered =>
    server.registerTool(
      tool.name,
      {
        title: tool.title ?? tool.name,
        description: tool.description,
        inputSchema: inputSchemaOf(tool),
        annotations: {
          title: tool.title ?? tool.name,
          readOnlyHint: tool.readOnly,
        },
      },
      (args) => relay(tool.name, ArgsSchema.parse(args)),
    );

  const serve = (server: McpServer, next: DmsListedTool[]) => {
    const current = registered.get(server) ?? new Map<string, Registered>();
    registered.set(server, current);
    const previous = new Map(listed.map((tool) => [tool.name, tool]));
    for (const [name, handle] of current) {
      const kept = next.find((tool) => tool.name === name);
      const before = previous.get(name);
      if (
        kept === undefined ||
        before === undefined ||
        !sameTool(kept, before)
      ) {
        handle.remove();
        current.delete(name);
      }
    }
    for (const tool of next) {
      if (!current.has(tool.name))
        current.set(tool.name, register(server, tool));
    }
  };

  return {
    attach(server) {
      if (!servers.includes(server)) {
        servers.push(server);
        serve(server, listed);
      }
      return () => {
        const index = servers.indexOf(server);
        if (index !== -1) servers.splice(index, 1);
        registered.delete(server);
      };
    },
    async refresh() {
      const asker = deps.currentAsker();
      const token = asker?.memberToken;
      const all =
        token === undefined
          ? []
          : await deps.client.listTools({
              token,
              sessionId: deps.conversationId,
            });
      if (all === undefined) return;
      maxScope = asker?.maxScope ?? "read-write";
      const next =
        maxScope === "read" ? all.filter((tool) => tool.readOnly) : all;
      for (const server of servers) serve(server, next);
      listed = next;
    },
    names: () => listed.map((tool) => tool.name),
    isMemberConfirmed: (toolName) =>
      listed.some(
        (tool) => !tool.readOnly && bareToolName(toolName) === tool.name,
      ),
    neededScope: () =>
      maxScope === "read-write" &&
      listed.some((tool) => tool.name === ANALYST_LIST_ACTIONS_TOOL_NAME)
        ? "read-write"
        : "read",
  };
}
