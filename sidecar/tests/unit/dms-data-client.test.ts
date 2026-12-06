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
      model: { content: [{ type: "text", text: '{"ok":true}' }] },
      user: [],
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

describe("the /dms/mcp client's user-addressed blocks", () => {
  const SECRET = "Q3 revenue: 4,217,090 EUR";
  const MODEL_BLOCK = {
    type: "text",
    text: '{"delivery":"user","structure":"number"}',
  };

  async function answerWith(content: unknown[], isError?: boolean) {
    const { sent, fetchImpl } = fakeDms((one) =>
      Response.json({
        jsonrpc: "2.0",
        id: one.body.id,
        result: isError === undefined ? { content } : { content, isError },
      }),
    );
    const answer = await client(fetchImpl).callTool(
      "data_compute",
      {},
      { token: "dmsm_1", sessionId: "conv-1" },
    );
    return { answer, sent };
  }

  it("keeps a block addressed to the user alone out of what the model gets and hands its text over separately (fails a client that returns every block as the model's)", async () => {
    const { answer } = await answerWith([
      MODEL_BLOCK,
      {
        type: "text",
        text: JSON.stringify({ result: SECRET }),
        annotations: { audience: ["user"] },
      },
    ]);
    expect(JSON.stringify(answer.model)).not.toContain(SECRET);
    expect(answer.model.content).toEqual([MODEL_BLOCK]);
    expect(answer.user).toEqual([JSON.stringify({ result: SECRET })]);
  });

  it("sends a block with another audience, or none, to the model (fails a client that treats any audience annotation as user-only)", async () => {
    const shared = {
      type: "text",
      text: "both",
      annotations: { audience: ["user", "assistant"] },
    };
    const assistant = {
      type: "text",
      text: "model",
      annotations: { audience: ["assistant"] },
    };
    const { answer } = await answerWith([MODEL_BLOCK, shared, assistant]);
    expect(answer.user).toEqual([]);
    expect(answer.model.content.map((block) => block.text)).toEqual([
      MODEL_BLOCK.text,
      "both",
      "model",
    ]);
  });

  it("keeps isError on the model's part and a script's full error on the user's (fails a client that drops the error flag with the user block)", async () => {
    const error = JSON.stringify({
      ok: false,
      error: { code: "script_error", detail: "boom" },
    });
    const { answer } = await answerWith(
      [
        { type: "text", text: '{"ok":false,"delivery":"user"}' },
        { type: "text", text: error, annotations: { audience: ["user"] } },
      ],
      true,
    );
    expect(answer.model.isError).toBe(true);
    expect(answer.user).toEqual([error]);
  });

  it("answers the model only an unreadable answer when a block's annotations do not parse (fails a client that reads a malformed audience as none and hands the block to the model)", async () => {
    for (const annotations of [
      { audience: "user" },
      { audience: ["user", null] },
      null,
    ]) {
      const { answer } = await answerWith([
        MODEL_BLOCK,
        { type: "text", text: JSON.stringify({ result: SECRET }), annotations },
      ]);
      expect(JSON.stringify(answer.model)).not.toContain(SECRET);
      expect(answer.model.isError).toBe(true);
      expect(answer.user).toEqual([]);
    }
  });

  it("declares elicitation and user-content on every request (fails a client that leaves user-content undeclared, so a strict DMS sends no value at all)", async () => {
    const { answer, sent } = await answerWith([MODEL_BLOCK]);
    expect(answer.user).toEqual([]);
    for (const one of sent) {
      expect(one.headers.get("mcp-client-capabilities")).toBe(
        "elicitation, user-content",
      );
    }
  });

  it("answers no user text and an error for the model when the DMS refuses the call (fails a client that reports a refused call as an empty success)", async () => {
    const { fetchImpl } = fakeDms(() => new Response(null, { status: 500 }));
    const answer = await client(fetchImpl).callTool(
      "data_compute",
      {},
      { token: "dmsm_1", sessionId: "conv-1" },
    );
    expect(answer.user).toEqual([]);
    expect(answer.model.isError).toBe(true);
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
    expect(result.model.isError).toBe(true);
    expect(result.user).toEqual([]);
    expect(JSON.parse(result.model.content[0]?.text ?? "{}")).toMatchObject({
      ok: false,
      error: { code: "answer_not_accepted" },
    });
    expect(warnings.join("\n")).toContain("409");
  });
});
