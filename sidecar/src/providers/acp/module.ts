import type { AcpAgentName } from "../../constants/acp-agents.js";
import type { ProviderModule } from "../types.js";
import { checkAcpAvailability } from "./availability.js";
import { createAcpProvider } from "./provider.js";

/**
 * The module of one agent of the table: the same driver for every one of them,
 * told which agent it is. In its own process, so it leaves nothing for the
 * sidecar to reap or discard beyond the process it stops itself.
 */
export function createAcpModule(agent: AcpAgentName): ProviderModule {
  return {
    name: agent,
    create: (options, runtime) =>
      createAcpProvider({
        ...options,
        agent,
        mcpHttpRegistry: runtime.mcpHttpRegistry,
        getMcpUrl: runtime.getMcpUrl,
        createMcpDeps: runtime.createMcpDeps,
      }),
    checkAvailability: (context) => checkAcpAvailability(agent, context),
  };
}
