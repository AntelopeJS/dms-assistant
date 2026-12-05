import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ANALYST_COMPUTE_TOOL_NAME,
  ANALYST_LOAD_TOOL_NAME,
  ANALYST_READ_ROWS_TOOL_NAME,
  ANALYST_TOOL_NAMES,
} from "../../src/constants/analyst.js";
import { createDmsDataClient } from "../../src/mcp/dms-data-client.js";
import { buildDataRelayTools } from "../../src/mcp/tools/data-relay.js";
import type { TurnAsker } from "../../src/mcp/types.js";

const BACKEND = "http://127.0.0.1:5999";
const CONVERSATION = "conv-relay";

interface SentRequest {
  url: string;
  headers: Headers;
  body: unknown;
}

function recordingFetch(answer: () => Response) {
  const sent: SentRequest[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    sent.push({
      url: input instanceof Request ? input.url : input.toString(),
      headers: new Headers(init?.headers),
      body: z.json().parse(JSON.parse(z.string().parse(init?.body))),
    });
    return answer();
  };
  return { sent, fetchImpl };
}

function rpcAnswer(text: string): Response {
  return Response.json({
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text }] },
  });
}

function relayTools(
  fetchImpl: typeof fetch,
  asker: () => TurnAsker | undefined,
) {
  const client = createDmsDataClient({
    backendBaseUrl: `${BACKEND}/`,
    fetchImpl,
    logger: { warn: () => {} },
  });
  return buildDataRelayTools({
    client,
    conversationId: CONVERSATION,
    currentAsker: asker,
  });
}

function toolNamed(tools: ReturnType<typeof relayTools>, name: string) {
  const tool = tools.find((candidate) => candidate.name === name);
  if (tool === undefined) throw new Error(`no ${name}`);
  return tool;
}

describe("Analyst's data tools relayed to /dms/mcp", () => {
  it("are exactly the five data tools", () => {
    const { fetchImpl } = recordingFetch(() => rpcAnswer("{}"));
    const names = relayTools(fetchImpl, () => undefined).map((t) => t.name);
    expect(names).toEqual([...ANALYST_TOOL_NAMES]);
  });

  it("refuses a data_read_rows limit above the 20 rows /dms/mcp returns, and accepts 20", () => {
    const { fetchImpl } = recordingFetch(() => rpcAnswer("{}"));
    const schema = z.record(z.string(), z.instanceof(z.ZodType)).parse(
      toolNamed(
        relayTools(fetchImpl, () => undefined),
        ANALYST_READ_ROWS_TOOL_NAME,
      ).schema,
    );
    const input = { page: "/sales", table: "content" };
    const parse = (limit: number) =>
      z.object(schema).safeParse({ ...input, limit }).success;
    expect(parse(20)).toBe(true);
    expect(parse(21)).toBe(false);
  });

  it("calls /dms/mcp with the asker's member token and the conversation as the MCP session", async () => {
    const { sent, fetchImpl } = recordingFetch(() =>
      rpcAnswer('{"rowCount":2}'),
    );
    const tools = relayTools(fetchImpl, () => ({
      userId: "u1",
      tenantId: "t1",
      memberToken: "dmsm_first",
    }));
    const args = { name: "sales", page: "/sales", table: "content" };
    const answer = await toolNamed(tools, ANALYST_LOAD_TOOL_NAME).handler(args);

    expect(answer).toEqual({
      content: [{ type: "text", text: '{"rowCount":2}' }],
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe(`${BACKEND}/dms/mcp`);
    expect(sent[0]?.headers.get("authorization")).toBe("Bearer dmsm_first");
    expect(sent[0]?.headers.get("mcp-session-id")).toBe(CONVERSATION);
    expect(sent[0]?.body).toMatchObject({
      method: "tools/call",
      params: { name: ANALYST_LOAD_TOOL_NAME, arguments: args },
    });
  });

  it("reads the asker's current token on every call, so a refreshed token is used at once", async () => {
    const { sent, fetchImpl } = recordingFetch(() => rpcAnswer("{}"));
    let token = "dmsm_first";
    const tools = relayTools(fetchImpl, () => ({
      userId: "u1",
      tenantId: "t1",
      memberToken: token,
    }));
    const compute = toolNamed(tools, ANALYST_COMPUTE_TOOL_NAME);
    await compute.handler({ code: "return 1" });
    token = "dmsm_second";
    await compute.handler({ code: "return 2" });
    expect(sent.map((r) => r.headers.get("authorization"))).toEqual([
      "Bearer dmsm_first",
      "Bearer dmsm_second",
    ]);
  });

  it("reads nothing and calls nobody when the turn carries no member token", async () => {
    const { sent, fetchImpl } = recordingFetch(() => rpcAnswer("{}"));
    const tools = relayTools(fetchImpl, () => ({
      userId: "u1",
      tenantId: "t1",
    }));
    const answer = await toolNamed(tools, ANALYST_LOAD_TOOL_NAME).handler({
      name: "sales",
      page: "/sales",
      table: "content",
    });
    expect(answer.isError).toBe(true);
    expect(answer.content[0]?.text).toContain("no_user");
    expect(sent).toHaveLength(0);
  });

  it("answers a refused token as an error the model reads", async () => {
    const { fetchImpl } = recordingFetch(
      () => new Response('{"error":"unauthorized"}', { status: 401 }),
    );
    const tools = relayTools(fetchImpl, () => ({
      userId: "u1",
      tenantId: "t1",
      memberToken: "dmsm_revoked",
    }));
    const answer = await toolNamed(tools, ANALYST_COMPUTE_TOOL_NAME).handler({
      code: "return 1",
    });
    expect(answer.isError).toBe(true);
    expect(answer.content[0]?.text).toContain("dms_refused");
  });
});
