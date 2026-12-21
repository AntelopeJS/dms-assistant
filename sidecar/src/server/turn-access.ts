import { BUILDER_REFUSED_MESSAGE } from "../constants/analyst.js";
import type { AssistantMode } from "../state/assistant-mode.js";
import type { ProviderName, SavedSession } from "../state/types.js";
import type { RunnerContext } from "../agent/runner.js";
import type { AiMcpServer } from "../mcp/types.js";
import { maxScopeOf, mayRunBuilder } from "./access.js";
import { assertMemberCredential, turnProvider } from "./member-turn.js";
import type { SidecarServices } from "./services.js";

/** Whether the conversation's next turn runs as Analyst. */
function isAnalystTurn(
  services: SidecarServices,
  conversationId: string,
): boolean {
  return (
    services.conversationModes.state(conversationId).assistant === "analyst"
  );
}

/**
 * Lists the DMS's member tools again for an Analyst turn about to start. When
 * what they need differs from what the asker's token may do (the DMS lists
 * the action tools to a read-only token, or no longer lists them), asks the
 * backend for a token of the needed scope and, once it came, lists them
 * again with it: only a member who may act holds a token that writes, and
 * never one whose turns the run policy caps at reading.
 */
export async function refreshAnalystTools(
  services: SidecarServices,
  conversationId: string,
): Promise<void> {
  if (!isAnalystTurn(services, conversationId)) return;
  const mirror = services.dataToolMirrors.of(conversationId);
  await mirror.refresh();
  const credential = services.turnCredentials.get(conversationId);
  const maxScope = maxScopeOf(services.turnActors.get(conversationId));
  const needed = maxScope === "read" ? "read" : mirror.neededScope();
  credential?.noteCanAct(needed === "read-write");
  if (credential === undefined || credential.scope === needed) return;
  if (await credential.request(needed)) await mirror.refresh();
}

/**
 * Lets a turn start: refuses a Builder turn its asker may not run (in
 * production nobody may, and in development only the users the backend lets),
 * and a turn on the member's own subscription when they linked none.
 *
 * @throws Error with `BUILDER_REFUSED_MESSAGE` for a refused Builder turn
 * @throws TurnRefusedError for a member who linked no subscription
 */
export function admitTurn(
  services: SidecarServices,
  conversationId: string,
): void {
  assertMemberCredential(services, conversationId);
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
function resumableSessionId(
  saved: SavedSession | undefined,
  provider: ProviderName,
  assistant: AssistantMode,
): string | undefined {
  if (saved?.provider !== provider) return undefined;
  return (saved.assistant ?? "builder") === assistant ? saved.id : undefined;
}

/**
 * The session hooks of a turn: the saved session it resumes, and how the one
 * it opens is saved, with the provider and the mode it runs in.
 */
export function savedSessionHooks(
  services: SidecarServices,
  conversationId: string,
): Pick<RunnerContext, "savedSessionId" | "onSessionSaved"> {
  const provider = turnProvider(services, conversationId);
  const saved = services.conversationStore.get(conversationId)?.savedSession;
  const { assistant } = services.conversationModes.state(conversationId);
  return {
    savedSessionId: resumableSessionId(saved, provider, assistant),
    onSessionSaved: (id) =>
      services.conversationStore.saveSession(conversationId, {
        provider,
        assistant,
        id,
      }),
  };
}

/** The chat MCP server of a turn: Analyst's own tools, or the Builder's. */
export function createTurnMcpServer(
  services: SidecarServices,
  conversationId: string,
): AiMcpServer {
  return isAnalystTurn(services, conversationId)
    ? services.createAnalystMcpServer(conversationId)
    : services.createMcpServer(conversationId);
}
