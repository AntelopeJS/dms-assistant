import { BUILDER_REFUSED_MESSAGE } from "../constants/analyst.js";
import type { AssistantMode } from "../state/assistant-mode.js";
import type { ProviderName, SavedSession } from "../state/types.js";
import { mayRunBuilder } from "./access.js";
import type { SidecarServices } from "./services.js";

/** Whether the conversation's next turn runs as Analyst. */
export function isAnalystTurn(
  services: SidecarServices,
  conversationId: string,
): boolean {
  return (
    services.conversationModes.state(conversationId).assistant === "analyst"
  );
}

/**
 * Lets a turn start: refuses a Builder turn its asker may not run. In
 * production nobody may, and in development only the users the backend lets.
 *
 * @throws Error with `BUILDER_REFUSED_MESSAGE` for a refused Builder turn
 */
export function admitTurn(
  services: SidecarServices,
  conversationId: string,
): void {
  if (isAnalystTurn(services, conversationId)) return;
  const scope = {
    actor: services.turnActors.get(conversationId) ?? null,
    isDevelopment: services.isDevelopment,
  };
  if (!mayRunBuilder(scope)) throw new Error(BUILDER_REFUSED_MESSAGE);
}

/**
 * The saved session a turn resumes: one its provider opened in the turn's
 * mode, so an Analyst turn never resumes a Builder session or the reverse.
 */
export function resumableSessionId(
  saved: SavedSession | undefined,
  provider: ProviderName,
  assistant: AssistantMode,
): string | undefined {
  if (saved?.provider !== provider) return undefined;
  return (saved.assistant ?? "builder") === assistant ? saved.id : undefined;
}
