import { createServer, type Server } from "node:http";
import { z } from "zod";

/** One request the agent sent to the fake model, as the model would have read it. */
export interface ModelRequest {
  url: string;
  body: string;
}

export interface FakeModelServer {
  /** Where the agents' base URL points: no path. */
  origin: string;
  requests: ModelRequest[];
  close: () => Promise<void>;
}

/** What the fake model answers with, as a response header and body. */
interface ModelAnswer {
  type: string;
  body: string;
}

const ANSWER = "ok";
const USAGE = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };

function sse(chunks: readonly unknown[]): string {
  return chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("");
}

function geminiAnswer(url: string): ModelAnswer {
  const chunk = {
    candidates: [
      {
        content: { role: "model", parts: [{ text: ANSWER }] },
        finishReason: "STOP",
        index: 0,
      },
    ],
    usageMetadata: {
      promptTokenCount: 1,
      candidatesTokenCount: 1,
      totalTokenCount: 2,
    },
  };
  if (url.includes("alt=sse")) {
    return { type: "text/event-stream", body: sse([chunk]) };
  }
  return {
    type: "application/json",
    body: JSON.stringify(url.includes("stream") ? [chunk] : chunk),
  };
}

const StreamFlagSchema = z.looseObject({ stream: z.boolean().optional() });

function isStreaming(body: string): boolean {
  try {
    return StreamFlagSchema.parse(JSON.parse(body)).stream === true;
  } catch {
    return false;
  }
}

function openAiAnswer(body: string): ModelAnswer {
  const base = { id: "c1", object: "chat.completion.chunk", created: 1 };
  if (isStreaming(body)) {
    return {
      type: "text/event-stream",
      body: sse([
        {
          ...base,
          choices: [
            {
              index: 0,
              delta: { role: "assistant", content: ANSWER },
              finish_reason: null,
            },
          ],
        },
        {
          ...base,
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: USAGE,
        },
      ]),
    };
  }
  return {
    type: "application/json",
    body: JSON.stringify({
      ...base,
      object: "chat.completion",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: ANSWER },
          finish_reason: "stop",
        },
      ],
      usage: USAGE,
    }),
  };
}

function answerTo(request: ModelRequest): ModelAnswer {
  const { url } = request;
  if (/generateContent/i.test(url)) return geminiAnswer(url);
  if (url.includes("countTokens")) {
    return { type: "application/json", body: '{"totalTokens":1}' };
  }
  if (url.includes("chat/completions")) return openAiAnswer(request.body);
  if (url.includes("/models")) {
    return {
      type: "application/json",
      body: JSON.stringify({
        object: "list",
        data: [
          { id: "fake-model", object: "model", created: 1, owned_by: "fake" },
        ],
      }),
    };
  }
  return { type: "application/json", body: "{}" };
}

const ListeningSchema = z.object({ port: z.number() });

function listen(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
}

/**
 * A model server on the loopback that records every request an agent CLI makes
 * and answers it with one word, in the Gemini or the OpenAI-compatible
 * dialect, by the request's path.
 */
export async function startFakeModelServer(): Promise<FakeModelServer> {
  const requests: ModelRequest[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const request: ModelRequest = {
        url: req.url ?? "",
        body: Buffer.concat(chunks).toString("utf8"),
      };
      requests.push(request);
      const answer = answerTo(request);
      res.writeHead(200, { "content-type": answer.type });
      res.end(answer.body);
    });
  });
  await listen(server);
  const { port } = ListeningSchema.parse(server.address());
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
