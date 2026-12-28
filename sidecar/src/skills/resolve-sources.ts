import path from "node:path";
import { LOCAL_SKILLS_PROVENANCE } from "../constants/skills.js";
import { loadedSkills } from "./build-catalog.js";
import type { SkillSource } from "./types.js";

/**
 * The final set of skill dirs the agent loads and the catalog scans: the
 * module-contributed dirs plus the machine-local `~/.claude/skills` dir, the
 * latter only when `allowLocalSkills` is on and not already declared by a module.
 */
export function resolveSkillSources(
  moduleDirs: readonly SkillSource[],
  allowLocalSkills: boolean,
  homeDir: string,
): SkillSource[] {
  const out = [...moduleDirs];
  if (!allowLocalSkills) return out;
  const localDir = path.join(homeDir, ".claude", "skills");
  if (out.some((s) => path.resolve(s.dir) === path.resolve(localDir))) {
    return out;
  }
  out.push({ module: LOCAL_SKILLS_PROVENANCE, dir: localDir });
  return out;
}

/**
 * The folders the agent reads its skills from: each source, and each skill of
 * the machine-local one, whose entries are often links to a folder elsewhere.
 */
export async function skillReadRoots(
  sources: readonly SkillSource[],
): Promise<string[]> {
  const local = await loadedSkills(
    sources.filter(({ module }) => module === LOCAL_SKILLS_PROVENANCE),
  );
  return [...sources, ...local].map(({ dir }) => dir);
}
