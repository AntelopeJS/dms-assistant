import { antelopeKnipConfig } from "@antelopejs/tooling-configs/knip";

/**
 * Knip config for the root package and the front end. `@anthropic-ai/claude-code`
 * is resolved from node_modules at runtime as an executable and never imported.
 * The sidecar is checked separately with its own config and manifest. The
 * preset adds the `frontend-vue` workspace and its entry points.
 * The e2e kit loads the journeys modules by path, so they are entries.
 */
export default {
  ...antelopeKnipConfig({
    ignoreDependencies: ["@anthropic-ai/claude-code"],
    entry: ["e2e/journeys/*.mjs", "e2e/builder/journeys/*.mjs"],
    project: ["e2e/**/*.mjs"],
  }),
  ignoreWorkspaces: ["sidecar"],
};
