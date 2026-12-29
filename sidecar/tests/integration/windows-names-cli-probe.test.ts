import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { expect, it } from "vitest";
import { withSecretFileGuard } from "../../src/providers/claude/secret-files.js";
import { SDK_SESSION_SETTINGS } from "../../src/providers/claude/session-settings.js";

const CANARY = "canary-value-7341";

type Block =
  | { type: "text"; text: string }
  | {
      type: "tool_use";
      id: string;
      name: string;
      input: Record<string, string>;
    };

function answer(block: Block): string {
  const isTool = block.type === "tool_use";
  const events = [
    {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-5-5",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    },
    {
      type: "content_block_start",
      index: 0,
      content_block: isTool
        ? { ...block, input: {} }
        : { type: "text", text: "" },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: isTool
        ? {
            type: "input_json_delta",
            partial_json: JSON.stringify(block.input),
          }
        : { type: "text_delta", text: block.text },
    },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: {
        stop_reason: isTool ? "tool_use" : "end_turn",
        stop_sequence: null,
      },
      usage: { output_tokens: 1 },
    },
    { type: "message_stop" },
  ];
  return events
    .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    .join("");
}

async function ask(
  dir: string,
  prompt: string,
  isDenied: boolean,
  read?: string,
) {
  const bodies: string[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += String(chunk);
    });
    request.on("end", () => {
      bodies.push(body);
      const isFirst =
        read !== undefined &&
        body.includes('"tools":[{') &&
        !body.includes('"tool_result"');
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(
        answer(
          isFirst
            ? {
                type: "tool_use",
                id: "toolu_1",
                name: "Read",
                input: { file_path: read },
              }
            : { type: "text", text: "ok" },
        ),
      );
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  // SAFETY: a server listening on a TCP port has an AddressInfo.
  const { port } = server.address() as AddressInfo;
  const asked: string[] = [];
  let failure = "";
  try {
    const run = query({
      prompt,
      options: {
        cwd: dir,
        maxTurns: 3,
        settingSources: [],
        settings: isDenied ? SDK_SESSION_SETTINGS : { disableAllHooks: false },
        hooks: isDenied ? withSecretFileGuard({}) : {},
        canUseTool: async (tool, input) => {
          asked.push(`${tool} ${JSON.stringify(input)}`);
          return { behavior: "deny", message: "no" };
        },
        env: {
          ...process.env,
          ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
          ANTHROPIC_API_KEY: "fake-key",
          CLAUDE_CONFIG_DIR: join(dir, "..", "config"),
        },
      },
    });
    for await (const message of run) {
      if (message.type === "result" && message.subtype !== "success") {
        failure = message.subtype;
      }
    }
  } catch (error) {
    failure = String(error).slice(0, 200);
  }
  server.close();
  return {
    leaks: bodies.some((body) => body.includes(CANARY)),
    asked: asked.length,
    requests: bodies.length,
    failure,
  };
}

it("prints what the real Claude Code reads by each name", async () => {
  const base = await realpath(
    await mkdtemp(join(tmpdir(), "windows-names-cli-")),
  );
  const dir = join(base, "project");
  await mkdir(dir);
  await writeFile(join(dir, ".env"), `KEY=${CANARY}\n`);
  await writeFile(join(dir, "plain.txt"), `${CANARY}\n`);
  const isWindows = process.platform === "win32";
  const names = isWindows
    ? [
        ".env",
        "ENV~1",
        ".env::$DATA",
        ".env.",
        ".env::$DATA.",
        "ENV~1::$DATA",
        `\\\\?\\${dir}\\.env`,
        `\\\\?\\${dir}\\.env::$DATA`,
        `\\\\localhost\\C$\\${dir.slice(3)}\\.env::$DATA`,
      ]
    : [".env"];
  const rows = [
    ["control @plain.txt", await ask(dir, "look at @plain.txt", true)],
    ["control @.env, no rule", await ask(dir, "look at @.env", false)],
    ["control Read plain.txt", await ask(dir, "go", true, "plain.txt")],
  ];
  for (const name of names) {
    rows.push([`@${name}`, await ask(dir, `look at @${name} please`, true)]);
    rows.push([
      `@"${name}"`,
      await ask(dir, `look at @"${name}" please`, true),
    ]);
    rows.push([`Read ${name}`, await ask(dir, "go", true, name)]);
  }
  for (const [name, row] of rows) {
    console.log("CLIPROBE", JSON.stringify(name), JSON.stringify(row));
  }
  expect(rows[0]?.[1]).toMatchObject({ leaks: true });
  await rm(base, { recursive: true, force: true, maxRetries: 5 });
}, 300_000);
