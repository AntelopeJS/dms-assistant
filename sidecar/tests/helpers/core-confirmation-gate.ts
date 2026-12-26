import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/**
 * The gate of the `@antelopejs/dms` this repository pins, by path: the
 * package's exports keep its `dist` private.
 */
const CORE_GATE_PATH = fileURLToPath(
  new URL(
    "../../../node_modules/@antelopejs/dms/dist/mcp/confirmation-gate.js",
    import.meta.url,
  ),
);

const ToolResultSchema = z.object({
  content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
  isError: z.boolean().optional(),
});

const GateSchema = z.object({
  hold: z.function({
    input: [z.string(), z.string(), z.json()],
    output: ToolResultSchema.optional(),
  }),
});

/** The MCP session a test's calls come from: the DMS keeps each hold for one session. */
export const SESSION = "chat";

/** A tool answer's text blocks joined by lines, as Claude hands them to the chat. */
export function joinedText(result: z.infer<typeof ToolResultSchema>): string {
  return result.content.map((block) => block.text).join("\n");
}

const CoreGateModuleSchema = z.object({
  REPEAT_CONFIRMATION_WINDOW_MS: z.number(),
  createRepeatConfirmationGate: z.function({
    input: [z.function({ input: [], output: z.number() })],
    output: GateSchema,
  }),
});

export const coreConfirmationGate = CoreGateModuleSchema.parse(
  createRequire(import.meta.url)(CORE_GATE_PATH),
);

const TOOLS_FOLDER = join(dirname(CORE_GATE_PATH), "tools");

/** The tools whose calls the pinned DMS passes through that gate. */
export const DMS_GATED_TOOLS: readonly string[] = readdirSync(TOOLS_FOLDER)
  .filter((name) => name.endsWith(".js"))
  .flatMap((name) => [
    ...readFileSync(join(TOOLS_FOLDER, name), "utf8").matchAll(
      /repeatConfirmation\.run\(\w+, "(\w+)"/g,
    ),
  ])
  .flatMap((match) => match[1] ?? []);
