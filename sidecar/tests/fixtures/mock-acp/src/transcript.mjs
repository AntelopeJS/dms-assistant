import { readFileSync } from "node:fs";
import { z } from "zod";
import { CWD_PLACEHOLDER } from "./constants.mjs";

const RecordSchema = z.record(z.string(), z.unknown());

const OptionSchema = z.looseObject({
  optionId: z.string(),
  name: z.string(),
  kind: z.string(),
});

const WriteSchema = z.object({ path: z.string(), content: z.string() });

/**
 * @typedef {object} Step
 * @property {Record<string, unknown>} [update] A `session/update` the agent sends.
 * @property {{ path: string, content: string }} [write] A file the agent writes under the session's project root.
 * @property {Permission} [permission] A permission request, and what follows each answer.
 * @property {McpCall} [mcpCall] A call of a tool of an HTTP MCP server of the session, really made, and the update that ends the tool call with what it returned.
 *
 * @typedef {object} McpCall
 * @property {string} toolCallId The tool call the step ends.
 * @property {string} server
 * @property {string} tool
 * @property {Record<string, unknown>} arguments
 *
 * @typedef {object} Permission
 * @property {Record<string, unknown>} toolCall
 * @property {z.infer<typeof OptionSchema>[]} options
 * @property {Step[]} allowed Played when the answer picks an allow option.
 * @property {Step[]} refused Played when it picks any other.
 */

const McpCallSchema = z.object({
  toolCallId: z.string(),
  server: z.string(),
  tool: z.string(),
  arguments: RecordSchema,
});

/** @type {z.ZodType<Step>} */
const StepSchema = z.lazy(() =>
  z.object({
    update: RecordSchema.optional(),
    write: WriteSchema.optional(),
    permission: PermissionSchema.optional(),
    mcpCall: McpCallSchema.optional(),
  }),
);

/** @type {z.ZodType<Permission>} */
const PermissionSchema = z.object({
  toolCall: RecordSchema,
  options: z.array(OptionSchema),
  allowed: z.array(StepSchema),
  refused: z.array(StepSchema),
});

const TranscriptSchema = z.looseObject({
  signedOutMessage: z.string(),
  initialize: RecordSchema,
  sessionNew: RecordSchema,
  turns: z.array(
    z.object({
      match: z.string(),
      steps: z.array(StepSchema),
      result: RecordSchema,
    }),
  ),
});

/** @typedef {z.infer<typeof TranscriptSchema>} Transcript */

/**
 * The transcript recorded for one agent, read from `transcripts/<agent>.json`.
 *
 * @param {string} agent
 * @returns {Transcript}
 */
export function loadTranscript(agent) {
  const file = new URL(`../transcripts/${agent}.json`, import.meta.url);
  return TranscriptSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

/**
 * The first turn whose `match` is in the prompt's text; the empty match takes
 * any prompt.
 *
 * @param {Transcript} transcript
 * @param {string} promptText
 */
export function turnFor(transcript, promptText) {
  const turn = transcript.turns.find((candidate) =>
    promptText.includes(candidate.match),
  );
  if (turn === undefined) {
    throw new Error(`mock-acp: no turn matches the prompt "${promptText}"`);
  }
  return turn;
}

/**
 * A step with the project root of the session written where the recording has
 * the placeholder.
 *
 * @param {Step} step
 * @param {string} cwd
 * @returns {Step}
 */
export function withCwd(step, cwd) {
  const escaped = JSON.stringify(cwd).slice(1, -1);
  const text = JSON.stringify(step).replaceAll(CWD_PLACEHOLDER, escaped);
  return StepSchema.parse(JSON.parse(text));
}
