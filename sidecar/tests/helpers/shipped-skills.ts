import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const requireFromHere = createRequire(import.meta.url);

/**
 * The Markdown files of the DMS workflow skills the module installs: the
 * `skills` directory of the `@antelopejs/agent-skills` its root package
 * resolves, the directory the chat loads.
 */
export function shippedSkillTexts(): string[] {
  const skillsDir = join(
    dirname(requireFromHere.resolve("@antelopejs/agent-skills/package.json")),
    "skills",
  );
  return readdirSync(skillsDir, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".md"))
    .map((path) => readFileSync(join(skillsDir, path), "utf8"));
}
