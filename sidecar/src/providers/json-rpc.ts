import type { Readable, Writable } from "node:stream";
import { z } from "zod";
import {
  JSON_RPC_INTERNAL_ERROR_CODE,
  JSON_RPC_LINE_SEPARATOR,
  JSON_RPC_VERSION,
} from "../constants/json-rpc.js";
import type { JsonValue } from "../protocol/json.js";

/** The error a JSON-RPC peer answered a request with, its `code` kept for the caller to read. */
export class JsonRpcError extends Error {
  readonly code: number;

  constructor(message: string, code: number) {
    super(message);
    this.name = "JsonRpcError";
    this.code = code;
  }
}

interface JsonRpcErrorBody {
  code: number;
  message: string;
}

const jsonRpcFrameSchema = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});

type JsonRpcFrame = z.infer<typeof jsonRpcFrameSchema>;

type ServerRequestFrame = JsonRpcFrame & {
  id: number | string;
  method: string;
};

interface JsonRpcPayload {
  id?: number | string;
  method?: string;
  params?: JsonValue;
  result?: JsonValue;
  error?: JsonRpcErrorBody;
}

export interface JsonRpcNotification {
  method: string;
  params: unknown;
}

export interface JsonRpcServerRequest {
  id: number | string;
  method: string;
  params: unknown;
}

export interface JsonRpcHandlers {
  onNotification: (notification: JsonRpcNotification) => void;
  /** Resolved value is sent back as the JSON-RPC result. */
  onServerRequest: (request: JsonRpcServerRequest) => Promise<JsonValue>;
  /**
   * Called once, with the reason, when the client aborts. A turn in flight only
   * hears from the peer through notifications, so the child's death has to
   * reach it from here, or it waits for a notification that never comes.
   */
  onAbort?: (reason: Error) => void;
}

/** What the client says when its peer goes quiet or away, in the peer's own words. */
export interface JsonRpcMessages {
  /** The peer's output stream closed. */
  transportClosed: string;
  /** A bounded request got no answer in time. */
  requestTimeout: string;
}

export interface JsonRpcRequestOptions {
  /**
   * Fails the request after this long with no answer. Reserved for the calls
   * that run outside a session's idle timer; a turn is never bounded here.
   */
  timeoutMs?: number;
}

export interface JsonRpcClient {
  request(
    method: string,
    params?: JsonValue,
    options?: JsonRpcRequestOptions,
  ): Promise<void>;
  requestDecoded<S extends z.ZodType>(
    schema: S,
    method: string,
    params?: JsonValue,
    options?: JsonRpcRequestOptions,
  ): Promise<z.output<S>>;
  notify(method: string, params?: JsonValue): void;
  /**
   * Fails every in-flight request and every later one. Called on dispose, and
   * on the child's own death: the transport carries no other end-of-life
   * signal, so without it a request outlives the process answering it.
   */
  abort(reason: Error): void;
}

interface PendingRequest {
  reject: (reason: Error) => void;
  settle: (frame: JsonRpcFrame) => void;
}

/**
 * Inbound frames carry an id in two unrelated spaces: a reply to one of our
 * requests, and a request the server originates. Only the presence of `method`
 * separates them.
 */
function isServerRequest(frame: JsonRpcFrame): frame is ServerRequestFrame {
  return frame.id !== undefined && frame.method !== undefined;
}

function isResponse(frame: JsonRpcFrame): boolean {
  return frame.id !== undefined && frame.method === undefined;
}

function settleFrame<S extends z.ZodType>(
  schema: S,
  frame: JsonRpcFrame,
  resolve: (value: z.output<S>) => void,
  reject: (reason: Error) => void,
): void {
  if (frame.error !== undefined) {
    reject(new JsonRpcError(frame.error.message, frame.error.code));
    return;
  }
  const decoded = schema.safeParse(frame.result);
  if (decoded.success) resolve(decoded.data);
  else reject(decoded.error);
}

/** The reply to a server request whose handler failed. */
function failureReply(id: number | string, message: string): JsonRpcPayload {
  return { id, error: { code: JSON_RPC_INTERNAL_ERROR_CODE, message } };
}

function parseFrame(line: string): JsonRpcFrame | null {
  try {
    return jsonRpcFrameSchema.parse(JSON.parse(line));
  } catch {
    return null;
  }
}

/**
 * Registers the request under its id, settled by its reply, failed by an abort
 * or, when bounded, by its timeout.
 */
function trackRequest<S extends z.ZodType>(
  pending: Map<number, PendingRequest>,
  id: number,
  schema: S,
  options: JsonRpcRequestOptions | undefined,
  messages: JsonRpcMessages,
): Promise<z.output<S>> {
  return new Promise<z.output<S>>((resolve, reject) => {
    const timer =
      options?.timeoutMs === undefined
        ? null
        : setTimeout(() => {
            pending.delete(id);
            reject(new Error(messages.requestTimeout));
          }, options.timeoutMs);
    const clear = (): void => {
      if (timer !== null) clearTimeout(timer);
    };
    pending.set(id, {
      reject: (reason) => {
        clear();
        reject(reason);
      },
      settle: (frame) => {
        clear();
        settleFrame(schema, frame, resolve, reject);
      },
    });
  });
}

/**
 * A JSON-RPC client over the child's stdin and stdout. The stdout `close` event
 * is the end-of-life the transport itself reports: the process watchdog aborts
 * with a better reason when it gets there first, and this one covers a stream
 * that closes while the child lingers. A write that races the child's exit
 * fails on stdin with `EPIPE`, which aborts the client too: an `error` event
 * nobody listens to takes the whole sidecar down.
 */
export function createJsonRpcClient(
  stdin: Writable,
  stdout: Readable,
  handlers: JsonRpcHandlers,
  messages: JsonRpcMessages,
): JsonRpcClient {
  const pending = new Map<number, PendingRequest>();
  let nextId = 1;
  let buffer = "";
  let aborted: Error | null = null;

  function write(payload: JsonRpcPayload): void {
    if (aborted !== null) return;
    stdin.write(
      `${JSON.stringify({ jsonrpc: JSON_RPC_VERSION, ...payload })}${JSON_RPC_LINE_SEPARATOR}`,
    );
  }

  function abort(reason: Error): void {
    if (aborted !== null) return;
    aborted = reason;
    const waiters = [...pending.values()];
    pending.clear();
    for (const waiter of waiters) waiter.reject(reason);
    handlers.onAbort?.(reason);
  }

  function settleResponse(frame: JsonRpcFrame): void {
    const id = Number(frame.id);
    const waiter = pending.get(id);
    if (waiter === undefined) return;
    pending.delete(id);
    waiter.settle(frame);
  }

  function serveRequest(frame: ServerRequestFrame): void {
    const { id } = frame;
    handlers
      .onServerRequest({
        id,
        method: frame.method,
        params: frame.params,
      })
      .then((result) => write({ id, result }))
      .catch((error: unknown) =>
        write(
          failureReply(
            id,
            error instanceof Error ? error.message : String(error),
          ),
        ),
      );
  }

  function dispatch(frame: JsonRpcFrame): void {
    if (isServerRequest(frame)) {
      serveRequest(frame);
      return;
    }
    if (isResponse(frame)) {
      settleResponse(frame);
      return;
    }
    if (frame.method === undefined) return;
    handlers.onNotification({ method: frame.method, params: frame.params });
  }

  function consume(chunk: string): void {
    buffer += chunk;
    const lines = buffer.split(JSON_RPC_LINE_SEPARATOR);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim() === "") continue;
      const frame = parseFrame(line);
      if (frame !== null) dispatch(frame);
    }
  }

  stdin.on("error", (error) => abort(error));
  stdout.setEncoding("utf8");
  stdout.on("data", (chunk: string) => consume(chunk));
  stdout.on("close", () => abort(new Error(messages.transportClosed)));

  const requestDecoded: JsonRpcClient["requestDecoded"] = (
    schema,
    method,
    params,
    options,
  ) => {
    if (aborted !== null) return Promise.reject(aborted);
    const id = nextId++;
    const settled = trackRequest(pending, id, schema, options, messages);
    write({ id, method, params: params ?? {} });
    return settled;
  };

  return {
    async request(method, params, options) {
      await requestDecoded(z.unknown(), method, params, options);
    },
    requestDecoded,
    notify(method: string, params?: JsonValue): void {
      write({ method, params: params ?? {} });
    },
    abort,
  };
}
