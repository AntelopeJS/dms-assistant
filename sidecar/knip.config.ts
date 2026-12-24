import { antelopeKnipConfig } from "@antelopejs/tooling-configs/knip";

export default antelopeKnipConfig({
  entry: ["tests/**/*.test.ts"],
  project: ["src/**/*.ts", "tests/**/*.ts"],
  ignore: ["src/providers/codex/protocol/**"],
});
