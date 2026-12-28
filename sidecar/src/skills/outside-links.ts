import { readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { isWithinDirectory } from "../agent/edit-targets.js";
import {
  LOCAL_SKILLS_PROVENANCE,
  SKILL_FILE_NAME,
} from "../constants/skills.js";
import type { SkillSource } from "./types.js";

function realPathOf(target: string): Promise<string | null> {
  return realpath(target).catch(() => null);
}

/**
 * The entries of a source's folder that a link takes out of it, by the entry
 * itself or by its SKILL.md: a package must not hand the agent a file that is
 * not its own. The source's folder may itself be reached through a link, as in
 * pnpm's `node_modules`. The machine-local source has none: its entries are
 * the user's own, and often links.
 */
export async function skillsLinkedOutside(
  source: SkillSource,
): Promise<Set<string>> {
  if (source.module === LOCAL_SKILLS_PROVENANCE) return new Set();
  const root = await realPathOf(source.dir);
  if (root === null) return new Set();
  const names = await readdir(source.dir).catch(() => []);
  const checked = await Promise.all(
    names.map(async (name) => {
      const entry = path.join(source.dir, name);
      const reals = await Promise.all([
        realPathOf(entry),
        realPathOf(path.join(entry, SKILL_FILE_NAME)),
      ]);
      const isOutside = reals.some(
        (real) => real !== null && !isWithinDirectory(root, real),
      );
      return isOutside ? [name] : [];
    }),
  );
  return new Set(checked.flat());
}
