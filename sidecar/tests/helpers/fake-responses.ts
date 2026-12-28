import { createServer, type IncomingMessage, type Server } from "node:http";
import { z } from "zod";
import { CHATGPT_ACCESS_TOKEN_PATH } from "../../src/constants/chatgpt.js";
import type { LoopbackModelProviderBaseUrl } from "../../src/providers/codex/config.js";

const RESPONSES_PATH = "/v1/responses";
const ACCESS_TOKEN = "fake-access-token";
const TOOL_OUTPUT_TYPES = ["custom_tool_call_output", "function_call_output"];
const REQUEST_USER_INPUT_TOOL = "request_user_input";
const NOT_FOUND = 404;

/** What the real app-server sent the model endpoint for one model call. */
export interface CapturedModelRequest {
  model: string;
  /** The reasoning effort the call asked for, when it asked for one. */
  effort: string | null;
  /** The raw request body, for what the call carries in its instructions. */
  body: string;
  /** Whether the call answers a tool call of this turn, rather than the person's message. */
  endsWithToolOutput: boolean;
  /** What the last tool call of this turn returned to the model, when the call ends with one. */
  lastToolOutput: string | null;
}

/** One question the fake model puts to the person through `request_user_input`. */
export interface FakeUserInputQuestion {
  id: string;
  header: string;
  question: string;
  options: { label: string; description: string }[];
}

/** What the fake model does with one call. */
export type FakeModelTurn =
  | { kind: "say"; text: string }
  | { kind: "apply_patch"; patch: string }
  | { kind: "command"; command: string; escalates: boolean }
  | { kind: "request_user_input"; questions: FakeUserInputQuestion[] };

const ToolOutputPart = z.looseObject({ text: z.string().catch("") });

function joinTexts(parts: z.infer<typeof ToolOutputPart>[]): string {
  return parts.map((part) => part.text).join("\n");
}

const RequestBody = z.looseObject({
  model: z.string(),
  reasoning: z.looseObject({ effort: z.string().nullish() }).nullish(),
  input: z.array(
    z.looseObject({
      type: z.string().optional(),
      output: z
        .union([z.string(), z.array(ToolOutputPart).transform(joinTexts)])
        .optional()
        .catch(undefined),
    }),
  ),
});

interface ExecCall {
  type: "custom_tool_call";
  id: string;
  call_id: string;
  name: "exec";
  input: string;
}

interface FunctionCall {
  type: "function_call";
  id: string;
  call_id: string;
  name: typeof REQUEST_USER_INPUT_TOOL;
  arguments: string;
}

interface SaidMessage {
  type: "message";
  role: "assistant";
  id: string;
  content: { type: "output_text"; text: string }[];
}

const USAGE = {
  input_tokens: 1,
  input_tokens_details: null,
  output_tokens: 1,
  output_tokens_details: null,
  total_tokens: 2,
};

type ServerEvent =
  | { type: "response.created"; response: { id: string } }
  | {
      type: "response.output_item.done";
      item: ExecCall | FunctionCall | SaidMessage;
    }
  | {
      type: "response.completed";
      response: { id: string; usage: typeof USAGE };
    };

function commandScript(command: string, escalates: boolean): string {
  const call = escalates
    ? { cmd: command, sandbox_permissions: "require_escalated" }
    : { cmd: command };
  return `text(await tools.exec_command(${JSON.stringify(call)}));`;
}

/** Code mode's `exec` custom tool, which runs `script` with the other tools nested in it. */
function execCall(script: string, index: number): ExecCall {
  return {
    type: "custom_tool_call",
    id: `call-item-${index}`,
    call_id: `call-${index}`,
    name: "exec",
    input: script,
  };
}

function userInputCall(
  questions: FakeUserInputQuestion[],
  index: number,
): FunctionCall {
  return {
    type: "function_call",
    id: `call-item-${index}`,
    call_id: `call-${index}`,
    name: REQUEST_USER_INPUT_TOOL,
    arguments: JSON.stringify({ questions }),
  };
}

function itemFor(turn: FakeModelTurn, index: number) {
  switch (turn.kind) {
    case "say":
      return sayItem(turn.text);
    case "apply_patch":
      return execCall(
        `await tools.apply_patch(${JSON.stringify(turn.patch)});`,
        index,
      );
    case "command":
      return execCall(commandScript(turn.command, turn.escalates), index);
    case "request_user_input":
      return userInputCall(turn.questions, index);
  }
}

function sayItem(text: string): SaidMessage {
  return {
    type: "message",
    role: "assistant",
    id: "message-1",
    content: [{ type: "output_text", text }],
  };
}

function eventsFor(turn: FakeModelTurn, index: number): ServerEvent[] {
  const id = `response-${index}`;
  return [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      item: itemFor(turn, index),
    },
    { type: "response.completed", response: { id, usage: USAGE } },
  ];
}

const ListeningAddress = z.object({ port: z.number() });

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (chunk: Buffer) => {
      body += chunk.toString("utf8");
    });
    req.on("end", () => resolve(body));
  });
}

function capture(body: string): CapturedModelRequest {
  const parsed = RequestBody.parse(JSON.parse(body));
  const last = parsed.input.at(-1);
  return {
    model: parsed.model,
    effort: parsed.reasoning?.effort ?? null,
    body,
    endsWithToolOutput: TOOL_OUTPUT_TYPES.includes(last?.type ?? ""),
    lastToolOutput: last?.output ?? null,
  };
}

export interface FakeResponses {
  /** What a real app-server's config.toml names as its model provider. */
  baseUrl: LoopbackModelProviderBaseUrl;
  /** The sidecar's own address, as far as the app-server's token command is concerned. */
  mcpUrl: string;
  /** Every model call, in order. */
  requests: CapturedModelRequest[];
  close: () => Promise<void>;
}

/**
 * A Responses endpoint on loopback that a real Codex app-server talks to in
 * place of the ChatGPT plan's, and the token route its auth command reads. The
 * model it plays answers each call as `script` says; the app-server runs the
 * tool calls itself, so what a test sees of them is the approval it asks the
 * sidecar for and the file it writes.
 */
export function startFakeResponses(
  script: (request: CapturedModelRequest) => FakeModelTurn,
): Promise<FakeResponses> {
  const requests: CapturedModelRequest[] = [];
  const server: Server = createServer((req, res) => {
    void readBody(req).then((body) => {
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      if (path === CHATGPT_ACCESS_TOKEN_PATH) {
        res.end(ACCESS_TOKEN);
        return;
      }
      if (path !== RESPONSES_PATH) {
        res.statusCode = NOT_FOUND;
        res.end("{}");
        return;
      }
      const request = capture(body);
      requests.push(request);
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const event of eventsFor(script(request), requests.length)) {
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      }
      res.end();
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = ListeningAddress.parse(server.address());
      resolve({
        baseUrl: `http://127.0.0.1:${port}/v1`,
        mcpUrl: `http://127.0.0.1:${port}/mcp`,
        requests,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    });
  });
}
