import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

const FIXTURES = resolve(__dirname, "../fixtures");
const CLAUDE_STREAMS = join(FIXTURES, "claude-streams");
const CODEX_DUMPS = join(FIXTURES, "codex-dumps");

const PROJECT_FILES = {
  "src/pages/home.ts": "const a = 1;\nconst x = 'x';\nexport { a };\n",
  "package.json": '{ "dependencies": { "dayjs": "1" } }\n',
  "antelope.config.ts": "export default { url: a };\n",
  "note.txt": "alpha\nbeta\ngamma\n",
} as const satisfies Record<string, string>;

/** A fresh project folder holding the files the recorded calls read and edit. */
export function recordedProjectRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "recorded-project-"));
  for (const [path, content] of Object.entries(PROJECT_FILES)) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}

const SdkStreamSchema = z.array(z.custom<SDKMessage>());

/** The SDK messages of a recorded Claude stream, in the order the SDK sent them. */
export function readClaudeStream(name: string): SDKMessage[] {
  return SdkStreamSchema.parse(
    JSON.parse(readFileSync(join(CLAUDE_STREAMS, name), "utf8")),
  );
}

const CodexFrameSchema = z.object({
  dir: z.string(),
  msg: z.object({
    id: z.union([z.number(), z.string()]).optional(),
    method: z.string().optional(),
    params: z.unknown().optional(),
  }),
});

/** A frame the app-server sent: a notification, or a request when it has an id. */
export interface CodexInboundFrame {
  id?: number | string;
  method: string;
  params?: unknown;
}

/** Every frame a recorded Codex session received from the app-server, in order. */
export function readCodexInbound(name: string): CodexInboundFrame[] {
  return readFileSync(join(CODEX_DUMPS, name), "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .flatMap((line): CodexInboundFrame[] => {
      const { dir, msg } = CodexFrameSchema.parse(JSON.parse(line));
      if (dir !== "in" || msg.method === undefined) return [];
      return [{ id: msg.id, method: msg.method, params: msg.params }];
    });
}
