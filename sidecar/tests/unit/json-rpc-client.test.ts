import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createJsonRpcClient,
  JsonRpcError,
  type JsonRpcClient,
} from "../../src/providers/json-rpc.js";

const FrameSchema = z.looseObject({
  id: z.number().optional(),
  method: z.string().optional(),
});
type Frame = z.infer<typeof FrameSchema>;

const ABORT_REASON = "gone";
const TRANSPORT_CLOSED_MESSAGE = "peer closed its output stream";
const REQUEST_TIMEOUT_MESSAGE = "peer did not answer";
const SHORT_TIMEOUT_MS = 20;
const SETTLE_BUDGET_MS = 500;

interface Harness {
  client: JsonRpcClient;
  stdout: PassThrough;
  /** Frames the client wrote, as parsed objects. */
  sent: () => Frame[];
  /** Reasons the client reported to its owner when it aborted. */
  aborts: () => string[];
}

function harness(): Harness {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const written: Frame[] = [];
  stdin.on("data", (chunk: Buffer) => {
    for (const line of chunk.toString("utf8").split("\n")) {
      if (line.trim() === "") continue;
      written.push(FrameSchema.parse(JSON.parse(line)));
    }
  });
  const aborts: string[] = [];
  const client = createJsonRpcClient(
    stdin,
    stdout,
    {
      onNotification: () => {},
      onServerRequest: async () => ({}),
      onAbort: (reason) => aborts.push(reason.message),
    },
    {
      transportClosed: TRANSPORT_CLOSED_MESSAGE,
      requestTimeout: REQUEST_TIMEOUT_MESSAGE,
    },
  );
  return { client, stdout, sent: () => written, aborts: () => aborts };
}

function settles<T>(promise: Promise<T>): Promise<string> {
  return Promise.race([
    promise
      .then(() => "resolved")
      .catch((err: unknown) =>
        err instanceof Error ? err.message : String(err),
      ),
    new Promise<string>((resolve) =>
      setTimeout(() => resolve("still pending"), SETTLE_BUDGET_MS),
    ),
  ]);
}

describe("json-rpc client end-of-life", () => {
  it("fails an in-flight request when the transport closes", async () => {
    const { client, stdout } = harness();
    const inFlight = client.request("initialize", {});
    stdout.end();
    await expect(settles(inFlight)).resolves.toBe(TRANSPORT_CLOSED_MESSAGE);
  });

  it("fails every request made after an abort, without writing it out", async () => {
    const { client, sent } = harness();
    client.abort(new Error(ABORT_REASON));
    await expect(settles(client.request("thread/start", {}))).resolves.toBe(
      ABORT_REASON,
    );
    expect(sent()).toEqual([]);
  });

  it("keeps the first reason when the child dies twice over", async () => {
    const { client, stdout } = harness();
    const inFlight = client.request("initialize", {});
    client.abort(new Error(ABORT_REASON));
    stdout.end();
    await expect(settles(inFlight)).resolves.toBe(ABORT_REASON);
  });

  it("tells its owner once why it stopped, so a running turn can end", async () => {
    const { client, stdout, aborts } = harness();
    client.abort(new Error(ABORT_REASON));
    stdout.end();
    await settles(client.request("turn/start", {}));
    expect(aborts()).toEqual([ABORT_REASON]);
  });
});

describe("json-rpc client stdin failure", () => {
  it("aborts with the stream's error when a write races the child's exit, and rejects every pending request, with no unhandled error (fails a client that listens to nothing on stdin, whose EPIPE takes the sidecar down)", async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const aborts: string[] = [];
    const client = createJsonRpcClient(
      stdin,
      stdout,
      {
        onNotification: () => {},
        onServerRequest: async () => ({}),
        onAbort: (reason) => aborts.push(reason.message),
      },
      {
        transportClosed: TRANSPORT_CLOSED_MESSAGE,
        requestTimeout: REQUEST_TIMEOUT_MESSAGE,
      },
    );
    const inFlight = client.request("turn/start", {});
    const unhandled: Error[] = [];
    const record = (error: Error): void => {
      unhandled.push(error);
    };
    process.on("uncaughtException", record);
    try {
      stdin.destroy(new Error("write EPIPE"));
      await expect(settles(inFlight)).resolves.toBe("write EPIPE");
      await expect(settles(client.request("turn/start", {}))).resolves.toBe(
        "write EPIPE",
      );
      client.notify("session/cancel", {});
      await settles(Promise.resolve());
    } finally {
      process.off("uncaughtException", record);
    }
    expect(unhandled).toEqual([]);
    expect(aborts).toEqual(["write EPIPE"]);
  });
});

describe("json-rpc client request timeout", () => {
  it("fails a bounded request the server never answers", async () => {
    const { client } = harness();
    const inFlight = client.request(
      "skills/list",
      {},
      {
        timeoutMs: SHORT_TIMEOUT_MS,
      },
    );
    await expect(settles(inFlight)).resolves.toBe(REQUEST_TIMEOUT_MESSAGE);
  });

  it("leaves an unbounded request pending, so a long turn is never cut here", async () => {
    const { client } = harness();
    await expect(settles(client.request("turn/start", {}))).resolves.toBe(
      "still pending",
    );
  });

  it("does not fire the timeout once the answer has landed", async () => {
    const { client, stdout } = harness();
    const inFlight = client.request(
      "skills/list",
      {},
      {
        timeoutMs: SHORT_TIMEOUT_MS,
      },
    );
    stdout.write(`${JSON.stringify({ id: 1, result: { data: [] } })}\n`);
    await expect(settles(inFlight)).resolves.toBe("resolved");
  });
});

describe("json-rpc client decoded requests", () => {
  const startSchema = z.object({ thread: z.object({ id: z.string() }) });

  it("resolves with the decoded reply", async () => {
    const { client, stdout } = harness();
    const inFlight = client.requestDecoded(startSchema, "thread/start", {});
    stdout.write(
      `${JSON.stringify({ id: 1, result: { thread: { id: "t1" } } })}\n`,
    );
    await expect(inFlight).resolves.toEqual({ thread: { id: "t1" } });
  });

  it("rejects a reply without the expected fields", async () => {
    const { client, stdout } = harness();
    const inFlight = client.requestDecoded(startSchema, "thread/start", {});
    stdout.write(`${JSON.stringify({ id: 1, result: { thread: {} } })}\n`);
    await expect(inFlight).rejects.toBeInstanceOf(z.ZodError);
  });
});

describe("json-rpc client error replies", () => {
  it("rejects with the peer's error code, so a caller can tell one failure from another (fails a client that keeps only the message, which the sign-in error of an ACP agent cannot be told apart by)", async () => {
    const { client, stdout } = harness();
    const inFlight = client.request("session/new", {});
    stdout.write(
      `${JSON.stringify({ id: 1, error: { code: -32000, message: "Authentication required" } })}\n`,
    );
    const failure = await inFlight.catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(JsonRpcError);
    expect(failure).toMatchObject({
      code: -32000,
      message: "Authentication required",
    });
  });
});
