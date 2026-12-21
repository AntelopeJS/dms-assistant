import type { ChannelActor, SavedPromptResolver } from "../channels/bridge";
import { promptService } from "./service";

/**
 * Resolves a saved prompt id to its origin when the prompt is the actor's
 * own; a failed read stamps nothing, and the message still goes.
 */
export function savedPromptOrigins(
  actor: Pick<ChannelActor, "userId" | "tenantId">,
): SavedPromptResolver {
  return async (savedPromptId) => {
    const prompt = await promptService
      .findOwn(actor, savedPromptId)
      .catch(() => undefined);
    return prompt === undefined
      ? undefined
      : { promptId: prompt._id, promptName: prompt.name };
  };
}
