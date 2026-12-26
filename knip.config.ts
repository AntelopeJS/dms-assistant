import { antelopeKnipConfig } from "@antelopejs/tooling-configs/knip";

/**
 * Knip config for the root package and the front end. The sidecar is checked
 * separately with its own config and manifest. The preset adds the
 * `frontend-vue` workspace and its entry points.
 * The e2e kit loads the journeys modules by path, so they are entries.
 */
export default {
  ...antelopeKnipConfig({
    entry: ["e2e/journeys/*.mjs", "e2e/builder/journeys/*.mjs"],
    project: ["e2e/**/*.mjs"],
  }),
  ignoreWorkspaces: ["sidecar"],
};
