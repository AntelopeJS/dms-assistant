import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createDmsDataClient,
  type DmsElicitation,
} from "../../src/mcp/dms-data-client.js";

const BACKEND = "http://127.0.0.1:5999";
const ELICITATION_ID = "dms-elicit:abc";

interface Sent {
  headers: Headers;
  body: { id?: unknown; method?: string; params?: unknown; result?: unknown };
}

const BodySchema = z.looseObject({
  id: z.unknown().optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
});

function sse(messages: unknown[]): string {
  return messages
    .map((message) => `event: message\ndata: ${JSON.stringify(message)}\n\n`)
    .join("");
}

function fakeDms(
  onCall: (sent: Sent, all: Sent[]) => Response | Promise<Response>,
) {
  const sent: Sent[] = [];
  const fetchImpl: typeof fetch = async (_input, init) => {
    const one: Sent = {
      headers: new Headers(init?.headers),
      body: BodySchema.parse(JSON.parse(z.string().parse(init?.body))),
    };
    sent.push(one);
    if (one.body.method === "initialize") {
      return Response.json({ jsonrpc: "2.0", id: one.body.id, result: {} });
    }
    return onCall(one, sent);
  };
  return { sent, fetchImpl };
}

function client(fetchImpl: typeof fetch, warnings: string[] = []) {
  return createDmsDataClient({
    backendBaseUrl: BACKEND,
    fetchImpl,
    logger: { warn: (message: string) => warnings.push(message) },
  });
}

function textResult(id: Sent["body"]["id"], text: string) {
  return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text }] } };
}

/** An execute that asks the user, then answers once the answer arrived. */
function askingDms(answerStatus = 202) {
  let answered: () => void = () => {};
  const answer = new Promise<void>((resolve) => {
    answered = resolve;
  });
  return fakeDms((one) => {
    if (one.body.method !== "tools/call") {
      if (answerStatus < 300) answered();
      return new Response(null, { status: answerStatus });
    }
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(
          encoder.encode(
            sse([
              {
                jsonrpc: "2.0",
                id: ELICITATION_ID,
                method: "elicitation/create",
                params: {
                  message: "Archive 2 rows?",
                  requestedSchema: { type: "object", properties: {} },
                  _meta: {
                    "antelopejs.dms/actionPreview": { proposalId: "p-1" },
                  },
                },
              },
            ]),
          ),
        );
        await answer;
        controller.enqueue(
          encoder.encode(sse([textResult(one.body.id, '{"ok":true}')])),
        );
        controller.close();
      },
    });
    return new Response(body, {
      headers: { "content-type": "text/event-stream" },
    });
  });
}

describe("the /dms/mcp client", () => {
  it("initializes each session and token once, declaring elicitation, before it calls: a client that skipped it would get no confirmation question from the DMS", async () => {
    const { sent, fetchImpl } = fakeDms((one) =>
      Response.json(textResult(one.body.id, "{}")),
    );
    const dms = client(fetchImpl);
    const caller = { token: "dmsm_1", sessionId: "conv-1" };
    await dms.callTool("data_list_pages", {}, caller);
    await dms.callTool("data_list_pages", {}, caller);
    await dms.callTool("data_list_pages", {}, { ...caller, token: "dmsm_2" });
    expect(sent.map(({ body }) => body.method)).toEqual([
      "initialize",
      "tools/call",
      "tools/call",
      "initialize",
      "tools/call",
    ]);
    expect(sent[0]?.body.params).toMatchObject({
      capabilities: { elicitation: {} },
    });
    expect(sent[1]?.headers.get("accept")).toContain("text/event-stream");
    expect(sent[1]?.headers.get("mcp-session-id")).toBe("conv-1");
    expect(sent[4]?.headers.get("authorization")).toBe("Bearer dmsm_2");
  });

  it("hands an elicitation in the call's stream to the caller and posts their answer back under its id, then reads the result", async () => {
    const { sent, fetchImpl } = askingDms();
    const asked: DmsElicitation[] = [];
    const result = await client(fetchImpl).callTool(
      "execute_action",
      { proposalId: "p-1" },
      {
        token: "dmsm_1",
        sessionId: "conv-1",
        onElicitation: async (request) => {
          asked.push(request);
          return { action: "accept", content: { confirmText: "ARCHIVE" } };
        },
      },
    );
    expect(asked).toEqual([
      {
        message: "Archive 2 rows?",
        requestedSchema: { type: "object", properties: {} },
        meta: { "antelopejs.dms/actionPreview": { proposalId: "p-1" } },
      },
    ]);
    expect(sent[2]?.body).toEqual({
      jsonrpc: "2.0",
      id: ELICITATION_ID,
      result: { action: "accept", content: { confirmText: "ARCHIVE" } },
    });
    expect(sent[2]?.headers.get("authorization")).toBe("Bearer dmsm_1");
    expect(result).toEqual({
      content: [{ type: "text", text: '{"ok":true}' }],
    });
  });

  it("declines an elicitation when the caller has no way to ask: a client that accepted would run the action unconfirmed", async () => {
    const { sent, fetchImpl } = askingDms();
    await client(fetchImpl).callTool(
      "execute_action",
      { proposalId: "p-1" },
      { token: "dmsm_1", sessionId: "conv-1" },
    );
    expect(sent[2]?.body.result).toEqual({ action: "decline" });
  });

  it("lists the tools the DMS serves, with their schemas and whether they only read", async () => {
    const { fetchImpl } = fakeDms((one) =>
      Response.json({
        jsonrpc: "2.0",
        id: one.body.id,
        result: {
          tools: [
            {
              name: "execute_action",
              title: "Execute an action",
              description: "Runs it.",
              inputSchema: { type: "object", properties: {} },
              annotations: { readOnlyHint: false },
            },
            { name: "broken" },
          ],
        },
      }),
    );
    expect(
      await client(fetchImpl).listTools({ token: "dmsm_1", sessionId: "c" }),
    ).toEqual([
      {
        name: "execute_action",
        title: "Execute an action",
        description: "Runs it.",
        inputSchema: { type: "object", properties: {} },
        readOnly: false,
      },
    ]);
  });

  it("answers undefined when the DMS cannot be asked for its tools, so the last list is kept", async () => {
    const { fetchImpl } = fakeDms(() => new Response(null, { status: 401 }));
    expect(
      await client(fetchImpl).listTools({ token: "dmsm_1", sessionId: "c" }),
    ).toBeUndefined();
  });
});

describe("the /dms/mcp client's sessions", () => {
  it("keeps only a session's current token and nothing once the session is forgotten: a client that kept every (session, token) pair would grow with each token rotation and skip these initializes", async () => {
    const { sent, fetchImpl } = fakeDms((one) =>
      Response.json(textResult(one.body.id, "{}")),
    );
    const dms = client(fetchImpl);
    const first = { token: "dmsm_1", sessionId: "conv-1" };
    const rotated = { ...first, token: "dmsm_2" };
    await dms.callTool("data_list_pages", {}, first);
    await dms.callTool("data_list_pages", {}, rotated);
    await dms.callTool("data_list_pages", {}, first);
    dms.forget("conv-1");
    await dms.callTool("data_list_pages", {}, first);
    expect(
      sent
        .filter(({ body }) => body.method === "initialize")
        .map(({ headers }) => headers.get("authorization")),
    ).toEqual([
      "Bearer dmsm_1",
      "Bearer dmsm_2",
      "Bearer dmsm_1",
      "Bearer dmsm_1",
    ]);
  });
});

describe("the /dms/mcp client's answers to the DMS", () => {
  it("reports and logs an answer the DMS refused: a client that ignored the status would wait on a call the DMS no longer answers, or report its result as if the user's answer counted", async () => {
    const { fetchImpl } = askingDms(409);
    const warnings: string[] = [];
    const result = await client(fetchImpl, warnings).callTool(
      "execute_action",
      { proposalId: "p-1" },
      {
        token: "dmsm_1",
        sessionId: "conv-1",
        onElicitation: async () => ({ action: "accept" }),
      },
    );
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0]?.text ?? "{}")).toMatchObject({
      ok: false,
      error: { code: "answer_not_accepted" },
    });
    expect(warnings.join("\n")).toContain("409");
  });
});
