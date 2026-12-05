import { z } from "zod";
import {
  CODEX_MODEL_LIST_MAX_PAGES,
  CODEX_MODEL_LIST_METHOD,
} from "../../constants/codex.js";
import type { JsonRpcClient } from "../json-rpc.js";
import { HANDSHAKE } from "./handshake.js";
import type { v2 } from "./protocol/index.js";

/** One reasoning effort a model accepts, as the settings page offers it. */
export interface CodexEffortOption {
  effort: string;
  description: string;
}

/** One model of the app-server's catalog, as the settings page offers it. */
export interface CodexModelOption {
  /** What `settings.model` of a turn takes. */
  id: string;
  displayName: string;
  description: string;
  efforts: CodexEffortOption[];
  /** The effort the model runs at when none is chosen. */
  defaultEffort: string;
  /** Whether it is the model Codex starts a thread on without a choice. */
  isDefault: boolean;
}

type WireModel = Pick<
  v2.Model,
  | "model"
  | "displayName"
  | "description"
  | "hidden"
  | "supportedReasoningEfforts"
  | "defaultReasoningEffort"
  | "isDefault"
>;

const wireModelSchema = z.object({
  model: z.string(),
  displayName: z.string(),
  description: z.string(),
  hidden: z.boolean(),
  supportedReasoningEfforts: z.array(
    z.object({ reasoningEffort: z.string(), description: z.string() }),
  ),
  defaultReasoningEffort: z.string(),
  isDefault: z.boolean(),
}) satisfies z.ZodType<WireModel>;

const modelListResponseSchema = z.object({
  data: z.array(wireModelSchema),
  nextCursor: z.string().nullable() satisfies z.ZodType<
    v2.ModelListResponse["nextCursor"]
  >,
});

function toOption(model: z.output<typeof wireModelSchema>): CodexModelOption {
  return {
    id: model.model,
    displayName: model.displayName,
    description: model.description,
    efforts: model.supportedReasoningEfforts.map((entry) => ({
      effort: entry.reasoningEffort,
      description: entry.description,
    })),
    defaultEffort: model.defaultReasoningEffort,
    isDefault: model.isDefault,
  };
}

type ModelListPage = z.output<typeof modelListResponseSchema>;

function readPage(
  client: Pick<JsonRpcClient, "requestDecoded">,
  cursor: string | null,
): Promise<ModelListPage> {
  const params = { cursor } satisfies v2.ModelListParams;
  return client.requestDecoded(
    modelListResponseSchema,
    CODEX_MODEL_LIST_METHOD,
    params,
    HANDSHAKE,
  );
}

/**
 * The models the picker offers, read from the app-server's own catalog, hidden
 * ones left out. Follows the cursor to the last page.
 */
export async function listCodexModels(
  client: Pick<JsonRpcClient, "requestDecoded">,
): Promise<CodexModelOption[]> {
  const listed: CodexModelOption[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < CODEX_MODEL_LIST_MAX_PAGES; page += 1) {
    const answer: ModelListPage = await readPage(client, cursor);
    listed.push(...answer.data.filter((model) => !model.hidden).map(toOption));
    if (answer.nextCursor === null) break;
    cursor = answer.nextCursor;
  }
  return listed;
}

/**
 * The reasoning effort a turn runs at: the chosen one when the model accepts
 * it, the model's own default otherwise, and none for a model the catalog does
 * not list, which leaves the choice to Codex.
 */
export function resolveCodexEffort(
  model: CodexModelOption | undefined,
  chosen: string | null,
): string | null {
  if (model === undefined) return null;
  const isAccepted = model.efforts.some((entry) => entry.effort === chosen);
  return chosen !== null && isAccepted ? chosen : model.defaultEffort;
}
