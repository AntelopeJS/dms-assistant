import { z } from "zod";
import type { ProviderSessionContext } from "../../agent/provider.js";
import { CODEX_TOKEN_USAGE_NOTIFICATION } from "../../constants/codex.js";
import type { JsonRpcNotification } from "../json-rpc.js";

const tokenUsageUpdatedSchema = z.object({
  turnId: z.string(),
  tokenUsage: z.object({
    last: z.object({
      inputTokens: z.number(),
      cachedInputTokens: z.number().default(0),
      outputTokens: z.number(),
      totalTokens: z.number(),
    }),
  }),
});

/**
 * `last` rather than `total`: the connection layer accumulates, and the thread
 * total would be counted again on every notification. A resumed thread repeats
 * the usage of its last turn, which was counted when that turn ran: only the
 * running turn and its sub-agents count.
 */
export function reportTokenUsage(
  ctx: ProviderSessionContext,
  notification: JsonRpcNotification,
  runningTurnId: string | null | undefined,
  isSubAgent: boolean,
): void {
  if (notification.method !== CODEX_TOKEN_USAGE_NOTIFICATION) return;
  if (ctx.onTokenUsage === undefined) return;
  const params = tokenUsageUpdatedSchema.safeParse(notification.params);
  if (!params.success) return;
  if (!isSubAgent && params.data.turnId !== runningTurnId) return;
  const last = params.data.tokenUsage.last;
  ctx.onTokenUsage({
    inputTokens: last.inputTokens,
    outputTokens: last.outputTokens,
    totalTokens: last.totalTokens,
    cacheReadTokens: last.cachedInputTokens,
  });
}
