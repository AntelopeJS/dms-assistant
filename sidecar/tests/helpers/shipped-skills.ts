import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const requireFromHere = createRequire(import.meta.url);

/**
 * The Markdown files of the DMS skills the module installs: the `skills`
 * directory of the `@antelopejs/dms` its root package resolves, which the
 * chat loads from the loaded dms module.
 */
export function shippedSkillTexts(): string[] {
  const skillsDir = join(
    dirname(requireFromHere.resolve("@antelopejs/dms/package.json")),
    "skills",
  );
  return readdirSync(skillsDir, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".md"))
    .map((path) => readFileSync(join(skillsDir, path), "utf8"));
}
