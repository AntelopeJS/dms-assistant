import { z } from "zod";
import {
  DATA_RELAY_LOG_PREFIX,
  DECLARED_CLIENT_CAPABILITIES,
  DATA_RELAY_TIMEOUT_MS,
  DMS_MCP_PROTOCOL_VERSION,
  DMS_MCP_ROUTE_PATH,
  MCP_CLIENT_CAPABILITIES_HEADER,
  MCP_SESSION_HEADER,
} from "../constants/analyst.js";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "../constants/mcp.js";
import { type JsonValue, JsonValueSchema } from "../protocol/json.js";
import type { McpToolResult } from "./define-tool.js";

/** A JSON object, as the DMS's MCP messages carry them. */
export type JsonObject = { [key: string]: JsonValue | undefined };

const JsonObjectSchema: z.ZodType<JsonObject> = z.record(
  z.string(),
  JsonValueSchema,
);

/** One tool `/dms/mcp` lists for a member token, as its `tools/list` hands it out. */
export interface DmsListedTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: JsonObject;
  readOnly: boolean;
}

/** A request `/dms/mcp` sends back while a call runs, to ask the user something. */
export interface DmsElicitation {
  message: string;
  requestedSchema: JsonObject;
  meta?: JsonObject;
}

/** The user's answer to one {@link DmsElicitation}, as MCP defines it. */
export interface DmsElicitationAnswer {
  action: "accept" | "decline" | "cancel";
  content?: Record<string, string>;
}

/** Whom a call to `/dms/mcp` acts as, and how it answers the DMS's questions. */
export interface DmsCaller {
  token: string;
  sessionId: string;
  /** Answers an elicitation the DMS sends during the call; left out, every one is declined. */
  onElicitation?: (request: DmsElicitation) => Promise<DmsElicitationAnswer>;
}

/**
 * What a `tools/call` answered, split at the client so no code past it can
 * hand the user's value to a provider: `model` holds every block not
 * addressed only to the user, `user` the text of each block whose audience is
 * exactly the user.
 */
export interface DmsToolAnswer {
  model: McpToolResult;
  user: string[];
}

/** Calls `/dms/mcp`'s member tools as the member a token names. */
export interface DmsDataClient {
  /** The tools the DMS serves this member now, or `undefined` when it could not be asked. */
  listTools(caller: DmsCaller): Promise<DmsListedTool[] | undefined>;
  callTool(
    name: string,
    args: Record<string, JsonValue | undefined>,
    caller: DmsCaller,
  ): Promise<DmsToolAnswer>;
  /** Drops what the client keeps for a session, once its conversation is gone. */
  forget(sessionId: string): void;
}

export interface DmsDataClientOptions {
  backendBaseUrl: string;
  fetchImpl?: typeof fetch;
  logger?: Pick<Console, "warn">;
  /** How long a call may go without an answer from the DMS, a pending elicitation aside. */
  timeoutMs?: number;
}

const EVENT_STREAM = "text/event-stream";
const ACCEPT = `application/json, ${EVENT_STREAM}`;
const EVENT_SEPARATOR = /\r?\n\r?\n/;
const DATA_PREFIX = "data:";
const DECLINED: DmsElicitationAnswer = { action: "decline" };
const BAD_ANSWER = "The DMS answered something unreadable.";
const ANSWER_REFUSED = "answer_not_accepted";

const USER_AUDIENCE = "user";
const ToolResultSchema = z.object({
  content: z.array(
    z.object({
      type: z.literal("text"),
      text: z.string(),
      annotations: z
        .object({ audience: z.array(z.string()).optional() })
        .optional()
        .catch(undefined),
    }),
  ),
  isError: z.boolean().optional(),
});
const RpcIdSchema = z.union([z.string(), z.number()]);
const RpcAnswerSchema = z.union([
  z.object({ id: RpcIdSchema.nullable(), result: JsonValueSchema }),
  z.object({
    id: RpcIdSchema.nullable(),
    error: z.object({ message: z.string() }),
  }),
]);
const ElicitationRequestSchema = z.object({
  id: RpcIdSchema,
  method: z.literal("elicitation/create"),
  params: z.object({
    message: z.string(),
    requestedSchema: JsonObjectSchema,
    _meta: JsonObjectSchema.optional(),
  }),
});
const ListedToolSchema = z.object({
  name: z.string(),
  title: z.string().optional(),
  description: z.string().catch(""),
  inputSchema: JsonObjectSchema,
  annotations: z
    .object({ readOnlyHint: z.boolean().optional() })
    .optional()
    .catch(undefined),
});
const ToolListSchema = z.object({ tools: z.array(JsonValueSchema) });
const ThrownReasonSchema = z.union([
  z.instanceof(Error).transform((error) => error.message),
  z.unknown().transform(String),
]);

const BytesSchema = z.instanceof(Uint8Array);

type RpcAnswer = z.infer<typeof RpcAnswerSchema>;
type ElicitationRequest = z.infer<typeof ElicitationRequestSchema>;

function failure(code: string, detail: string): DmsToolAnswer {
  return {
    model: {
      content: [
        {
          type: "text",
          text: JSON.stringify({ ok: false, error: { code, detail } }),
        },
      ],
      isError: true,
    },
    user: [],
  };
}

type ToolResult = z.infer<typeof ToolResultSchema>;

function isUserOnly(block: ToolResult["content"][number]): boolean {
  const audience = block.annotations?.audience;
  return (
    audience !== undefined &&
    audience.length === 1 &&
    audience[0] === USER_AUDIENCE
  );
}

function splitAnswer(result: ToolResult): DmsToolAnswer {
  const model: McpToolResult = {
    content: result.content
      .filter((block) => !isUserOnly(block))
      .map((block) => ({ type: block.type, text: block.text })),
  };
  if (result.isError !== undefined) model.isError = result.isError;
  return {
    model,
    user: result.content.filter(isUserOnly).map((block) => block.text),
  };
}

class RelayFailure extends Error {
  constructor(
    readonly code: string,
    detail: string,
  ) {
    super(detail);
  }
}

function parseJson(text: string): JsonValue | undefined {
  try {
    return JsonValueSchema.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}

function dataOf(event: string): string {
  return event
    .split(/\r?\n/)
    .filter((line) => line.startsWith(DATA_PREFIX))
    .map((line) => line.slice(DATA_PREFIX.length).trimStart())
    .join("\n");
}

/** A timer the call is abandoned on, paused while the user is being asked. */
interface Deadline {
  signal: AbortSignal;
  pause(): void;
  resume(): void;
}

function createDeadline(timeoutMs: number): Deadline {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => controller.abort(new Error("timed out")),
      timeoutMs,
    );
  };
  arm();
  return {
    signal: controller.signal,
    pause: () => clearTimeout(timer),
    resume: arm,
  };
}

/** One `/dms/mcp` endpoint, posted to as one caller. */
interface Endpoint {
  url: string;
  fetchImpl: typeof fetch;
}

function post(
  endpoint: Endpoint,
  caller: DmsCaller,
  message: JsonValue,
  signal: AbortSignal,
): Promise<Response> {
  return endpoint.fetchImpl(endpoint.url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${caller.token}`,
      accept: ACCEPT,
      "content-type": "application/json",
      [MCP_SESSION_HEADER]: caller.sessionId,
      [MCP_CLIENT_CAPABILITIES_HEADER]: DECLARED_CLIENT_CAPABILITIES,
    },
    body: JSON.stringify(message),
    signal,
  });
}

async function askCaller(
  caller: DmsCaller,
  request: ElicitationRequest,
): Promise<DmsElicitationAnswer> {
  if (caller.onElicitation === undefined) return DECLINED;
  try {
    const asked: DmsElicitation = {
      message: request.params.message,
      requestedSchema: request.params.requestedSchema,
    };
    if (request.params._meta !== undefined) asked.meta = request.params._meta;
    return await caller.onElicitation(asked);
  } catch {
    return { action: "cancel" };
  }
}

/** Asks the caller, with the call's timer paused, and posts their answer back under the request's id. */
async function answerElicitation(
  endpoint: Endpoint,
  caller: DmsCaller,
  request: ElicitationRequest,
  deadline: Deadline,
): Promise<void> {
  deadline.pause();
  const answer = await askCaller(caller, request);
  deadline.resume();
  const result =
    answer.content === undefined
      ? { action: answer.action }
      : { action: answer.action, content: answer.content };
  const posted = await post(
    endpoint,
    caller,
    { jsonrpc: "2.0", id: request.id, result },
    deadline.signal,
  );
  if (!posted.ok) {
    throw new RelayFailure(
      ANSWER_REFUSED,
      `The DMS did not accept the user's answer (${posted.status}), so whether the action ran is unknown: check before proposing it again.`,
    );
  }
}

/**
 * Reads an event-stream answer: requests the DMS sends ahead of the result
 * are answered as they come, and the answer with `id` ends the read.
 */
async function readStream(
  endpoint: Endpoint,
  response: Response,
  id: number,
  caller: DmsCaller,
  deadline: Deadline,
): Promise<RpcAnswer> {
  const reader = response.body?.getReader();
  if (reader === undefined) throw new RelayFailure("bad_answer", BAD_ANSWER);
  const decoder = new TextDecoder();
  let buffered = "";
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffered += decoder.decode(BytesSchema.parse(chunk.value), {
      stream: true,
    });
    const events = buffered.split(EVENT_SEPARATOR);
    buffered = events.pop() ?? "";
    for (const event of events) {
      const message = parseJson(dataOf(event));
      const elicitation = ElicitationRequestSchema.safeParse(message);
      if (elicitation.success) {
        try {
          await answerElicitation(endpoint, caller, elicitation.data, deadline);
        } catch (error) {
          await reader.cancel();
          throw error;
        }
        continue;
      }
      const answer = RpcAnswerSchema.safeParse(message);
      if (answer.success && answer.data.id === id) {
        await reader.cancel();
        return answer.data;
      }
    }
  }
  throw new RelayFailure(
    "bad_answer",
    "The DMS ended its stream without an answer.",
  );
}

async function answerOf(
  endpoint: Endpoint,
  response: Response,
  id: number,
  caller: DmsCaller,
  deadline: Deadline,
): Promise<RpcAnswer | undefined> {
  const isStream =
    response.headers.get("content-type")?.startsWith(EVENT_STREAM) === true;
  if (isStream) return readStream(endpoint, response, id, caller, deadline);
  return RpcAnswerSchema.safeParse(parseJson(await response.text())).data;
}

/** Sends one request and answers its result, or throws why it has none. */
async function rpc(
  endpoint: Endpoint,
  timeoutMs: number,
  caller: DmsCaller,
  call: { id: number; method: string; params: JsonObject },
): Promise<JsonValue> {
  const deadline = createDeadline(timeoutMs);
  try {
    const response = await post(
      endpoint,
      caller,
      { jsonrpc: "2.0", ...call },
      deadline.signal,
    );
    if (!response.ok) {
      throw new RelayFailure(
        "dms_refused",
        `The DMS refused the call (${response.status}): the user's sign-in may have ended.`,
      );
    }
    const answer = await answerOf(
      endpoint,
      response,
      call.id,
      caller,
      deadline,
    );
    if (answer === undefined) throw new RelayFailure("bad_answer", BAD_ANSWER);
    if ("error" in answer) {
      throw new RelayFailure("dms_refused", answer.error.message);
    }
    return answer.result;
  } finally {
    deadline.pause();
  }
}

function listedToolsOf(result: JsonValue): DmsListedTool[] | undefined {
  const listed = ToolListSchema.safeParse(result);
  if (!listed.success) return undefined;
  return listed.data.tools.flatMap((entry) => {
    const tool = ListedToolSchema.safeParse(entry);
    if (!tool.success) return [];
    const { name, title, description, inputSchema } = tool.data;
    const listedTool: DmsListedTool = {
      name,
      description,
      inputSchema,
      readOnly: tool.data.annotations?.readOnlyHint === true,
    };
    if (title !== undefined) listedTool.title = title;
    return [listedTool];
  });
}

/**
 * Relays calls to the DMS's own `/dms/mcp`, with the member token the backend
 * issued for the user who asked. The DMS runs each tool as that user, in
 * their tenant, with their roles: the sidecar asserts nothing. A session is
 * initialized once per token, declaring that it answers elicitations, so the
 * DMS can ask the user to confirm an action while its call runs; only its
 * current token is remembered, until the session is forgotten. Every request
 * also declares elicitation and user-content in its `mcp-client-capabilities`
 * header, so a DMS instance that never saw the session's `initialize` asks the
 * user too, and addresses a strict workspace's values to the user alone.
 */
export function createDmsDataClient(opts: DmsDataClientOptions): DmsDataClient {
  const logger = opts.logger ?? console;
  const timeoutMs = opts.timeoutMs ?? DATA_RELAY_TIMEOUT_MS;
  const endpoint: Endpoint = {
    url: `${opts.backendBaseUrl.replace(/\/$/, "")}${DMS_MCP_ROUTE_PATH}`,
    fetchImpl: opts.fetchImpl ?? fetch,
  };
  const initializedToken = new Map<string, string>();
  let nextId = 1;
  const request = (caller: DmsCaller, method: string, params: JsonObject) =>
    rpc(endpoint, timeoutMs, caller, { id: nextId++, method, params });

  async function ensureInitialized(caller: DmsCaller): Promise<void> {
    if (initializedToken.get(caller.sessionId) === caller.token) return;
    await request(caller, "initialize", {
      protocolVersion: DMS_MCP_PROTOCOL_VERSION,
      capabilities: { elicitation: {} },
      clientInfo: { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    });
    initializedToken.set(caller.sessionId, caller.token);
  }

  return {
    async listTools(caller) {
      try {
        await ensureInitialized(caller);
        return listedToolsOf(await request(caller, "tools/list", {}));
      } catch (err) {
        const reason = ThrownReasonSchema.parse(err);
        logger.warn(`${DATA_RELAY_LOG_PREFIX} tools/list failed (${reason})`);
        return undefined;
      }
    },
    async callTool(name, args, caller) {
      try {
        await ensureInitialized(caller);
        const result = ToolResultSchema.safeParse(
          await request(caller, "tools/call", { name, arguments: args }),
        );
        return result.success
          ? splitAnswer(result.data)
          : failure("bad_answer", BAD_ANSWER);
      } catch (err) {
        if (err instanceof RelayFailure) {
          if (err.code === ANSWER_REFUSED) {
            logger.warn(`${DATA_RELAY_LOG_PREFIX} ${name}: ${err.message}`);
          }
          return failure(err.code, err.message);
        }
        const reason = ThrownReasonSchema.parse(err);
        logger.warn(`${DATA_RELAY_LOG_PREFIX} ${name} failed (${reason})`);
        return failure("request_failed", reason);
      }
    },
    forget(sessionId) {
      initializedToken.delete(sessionId);
    },
  };
}
