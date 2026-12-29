import { z } from "zod";
import { ACP_STOP_REASONS } from "../../constants/acp.js";
import { JsonValueSchema } from "../../protocol/json.js";

/** A capability an agent declares by sending its (possibly empty) object. */
const capabilitySchema = z.union([z.looseObject({}), z.null()]).optional();

const agentCapabilitiesSchema = z
  .looseObject({
    loadSession: z.boolean().optional(),
    mcpCapabilities: z.looseObject({ http: z.boolean().optional() }).nullish(),
    promptCapabilities: z
      .looseObject({ image: z.boolean().optional() })
      .nullish(),
    sessionCapabilities: z
      .looseObject({ close: capabilitySchema, resume: capabilitySchema })
      .nullish(),
  })
  .nullish();

/**
 * The answer of `initialize`. The schemas of this file are the subset of the
 * Agent Client Protocol (v1) the sidecar uses, parsed where a frame arrives;
 * objects are loose, because an agent may send fields from a later revision of
 * the protocol and none of them is the sidecar's to refuse.
 */
export const initializeResultSchema = z.looseObject({
  protocolVersion: z.number(),
  agentCapabilities: agentCapabilitiesSchema,
});

/** What the agent declared it can do, with every absent capability read as off. */
export interface AgentCapabilities {
  loadSession: boolean;
  mcpHttp: boolean;
  image: boolean;
  resume: boolean;
  close: boolean;
}

export function capabilitiesOf(
  result: z.infer<typeof initializeResultSchema>,
): AgentCapabilities {
  const declared = result.agentCapabilities;
  const sessions = declared?.sessionCapabilities;
  return {
    loadSession: declared?.loadSession === true,
    mcpHttp: declared?.mcpCapabilities?.http === true,
    image: declared?.promptCapabilities?.image === true,
    resume: sessions?.resume !== undefined && sessions.resume !== null,
    close: sessions?.close !== undefined && sessions.close !== null,
  };
}

const configOptionSchema = z.looseObject({
  id: z.string(),
  category: z.string().nullish(),
  currentValue: z.string().nullish(),
});

/** The answer of `session/new`; `session/load` and `session/resume` answer the same fields, bar the id. */
export const sessionOpenedSchema = z.looseObject({
  sessionId: z.string().optional(),
  configOptions: z.array(configOptionSchema).nullish(),
  models: z.looseObject({ currentModelId: z.string().nullish() }).nullish(),
});

export type SessionOpened = z.infer<typeof sessionOpenedSchema>;

/** The model the agent says the session runs on, when it says. */
export function modelOf(opened: SessionOpened): string | undefined {
  const option = opened.configOptions?.find(
    (candidate) => candidate.category === "model" || candidate.id === "model",
  );
  return option?.currentValue ?? opened.models?.currentModelId ?? undefined;
}

export const TOOL_CALL_KINDS = [
  "read",
  "edit",
  "delete",
  "move",
  "search",
  "execute",
  "think",
  "fetch",
  "switch_mode",
  "other",
] as const;
export type ToolCallKind = (typeof TOOL_CALL_KINDS)[number];

const TOOL_CALL_STATUSES = [
  "pending",
  "in_progress",
  "completed",
  "failed",
] as const;
export type ToolCallStatus = (typeof TOOL_CALL_STATUSES)[number];

const textBlockSchema = z.looseObject({
  type: z.literal("text"),
  text: z.string(),
});

const contentItemSchema = z.looseObject({
  type: z.literal("content"),
  content: z.looseObject({ type: z.string(), text: z.string().optional() }),
});

const diffItemSchema = z.looseObject({
  type: z.literal("diff"),
  path: z.string(),
  oldText: z.string().nullish(),
  newText: z.string(),
});

/** The content a tool call reports that the sidecar reads: text, and file diffs. */
const toolContentSchema = z.union([contentItemSchema, diffItemSchema]);
export type ToolContent = z.infer<typeof toolContentSchema>;

/** Where Gemini CLI names the server and the tool of an MCP call it asks permission for. */
const geminiMetaSchema = z.looseObject({
  "gemini-cli": z.looseObject({
    mcp: z.looseObject({ server_name: z.string(), tool_name: z.string() }),
  }),
});

/**
 * The fields a tool call and its updates share, every one optional but the id.
 * A kind or a status this protocol revision does not name reads as absent, so a
 * later revision's value does not fail the frame.
 */
const toolCallFields = {
  toolCallId: z.string(),
  title: z.string().nullish(),
  kind: z.enum(TOOL_CALL_KINDS).nullish().catch(undefined),
  status: z.enum(TOOL_CALL_STATUSES).nullish().catch(undefined),
  content: z.array(z.unknown()).nullish(),
  locations: z.array(z.looseObject({ path: z.string() })).nullish(),
  rawInput: JsonValueSchema.optional(),
  rawOutput: JsonValueSchema.optional(),
  _meta: geminiMetaSchema.nullish().catch(undefined),
};

const toolCallSchema = z.looseObject(toolCallFields);
export type ToolCallFields = z.infer<typeof toolCallSchema>;

const messageChunkSchema = z.looseObject({ content: textBlockSchema });

const compactionSchema = z.looseObject({ status: z.string() });

const updateEnvelopeSchema = z.looseObject({
  sessionId: z.string(),
  update: z.looseObject({ sessionUpdate: z.string() }),
});

/** A `session/update` the sidecar maps, or one it passes over. */
export type SessionUpdate =
  | { kind: "message"; text: string }
  | { kind: "thought" }
  | { kind: "tool"; call: ToolCallFields }
  | { kind: "compaction"; status: string }
  | { kind: "ignored" };

const IGNORED: SessionUpdate = { kind: "ignored" };
const THOUGHT: SessionUpdate = { kind: "thought" };

function chunk(update: unknown, kind: "message" | "thought"): SessionUpdate {
  const parsed = messageChunkSchema.safeParse(update);
  if (!parsed.success) return IGNORED;
  return kind === "message"
    ? { kind, text: parsed.data.content.text }
    : THOUGHT;
}

function tool(update: unknown): SessionUpdate {
  const parsed = toolCallSchema.safeParse(update);
  return parsed.success ? { kind: "tool", call: parsed.data } : IGNORED;
}

function compaction(update: unknown): SessionUpdate {
  const parsed = compactionSchema.safeParse(update);
  return parsed.success
    ? { kind: "compaction", status: parsed.data.status }
    : IGNORED;
}

/** The session id and the update of a `session/update` notification, or undefined when it is not one. */
export function parseSessionUpdate(
  params: unknown,
): { sessionId: string; update: SessionUpdate } | undefined {
  const envelope = updateEnvelopeSchema.safeParse(params);
  if (!envelope.success) return undefined;
  const { sessionId, update } = envelope.data;
  switch (update.sessionUpdate) {
    case "agent_message_chunk":
      return { sessionId, update: chunk(update, "message") };
    case "agent_thought_chunk":
      return { sessionId, update: chunk(update, "thought") };
    case "tool_call":
    case "tool_call_update":
      return { sessionId, update: tool(update) };
    case "compaction_update":
      return { sessionId, update: compaction(update) };
    default:
      return { sessionId, update: IGNORED };
  }
}

/** The text items and file diffs among a tool call's content; any other item is passed over. */
export function toolContentOf(
  content: readonly unknown[] | null | undefined,
): ToolContent[] {
  return (content ?? []).flatMap((item) => {
    const parsed = toolContentSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

const PERMISSION_OPTION_KINDS = [
  "allow_once",
  "allow_always",
  "reject_once",
  "reject_always",
] as const;
export type PermissionOptionKind = (typeof PERMISSION_OPTION_KINDS)[number];

const permissionOptionSchema = z.looseObject({
  optionId: z.string(),
  name: z.string(),
  kind: z.string(),
});

export const permissionRequestSchema = z.looseObject({
  sessionId: z.string(),
  toolCall: toolCallSchema,
  options: z.array(permissionOptionSchema),
});

export type PermissionRequest = z.infer<typeof permissionRequestSchema>;

/** The id of the option of that kind the agent offered, when it offered one. */
export function optionOfKind(
  request: PermissionRequest,
  kind: PermissionOptionKind,
): string | undefined {
  return request.options.find((option) => option.kind === kind)?.optionId;
}

const usageSchema = z.looseObject({
  inputTokens: z.number().nullish(),
  outputTokens: z.number().nullish(),
  totalTokens: z.number().nullish(),
  cachedReadTokens: z.number().nullish(),
});

export const promptResultSchema = z.looseObject({
  stopReason: z.enum(ACP_STOP_REASONS).optional().catch(undefined),
  usage: usageSchema.nullish(),
});

export type PromptResult = z.infer<typeof promptResultSchema>;
