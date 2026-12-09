import { antelopeKnipConfig } from "@antelopejs/tooling-configs/knip";

/**
 * Knip config for the root package and the front end. `@anthropic-ai/claude-code`
 * is resolved from node_modules at runtime as an executable and never imported.
 * The published sidecar uses the root's runtime dependencies, so the SDK, MCP
 * and zod dependencies are ignored here: knip assigns their imports to the
 * sidecar workspace, which is checked separately with its own development
 * manifest. The preset adds the `frontend-vue` workspace and its entry points.
 * The e2e kit loads the journeys modules by path, so they are entries.
 */
export default {
  ...antelopeKnipConfig({
    ignoreDependencies: [
      "@anthropic-ai/claude-code",
      "@anthropic-ai/claude-agent-sdk",
      "@modelcontextprotocol/sdk",
      "zod",
    ],
    entry: ["e2e/journeys/*.mjs", "e2e/builder/journeys/*.mjs"],
    project: ["e2e/**/*.mjs"],
    ignore: ["sidecar/tests/**"],
  }),
  ignoreWorkspaces: ["sidecar"],
};
