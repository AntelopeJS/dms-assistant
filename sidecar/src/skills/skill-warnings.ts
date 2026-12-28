import path from "node:path";
import {
  SKILL_NAME_COLLISION_WARNING,
  SKILL_OUTSIDE_LINK_WARNING,
} from "../constants/skills.js";
import { buildSkillCatalog } from "./build-catalog.js";
import { skillsLinkedOutside } from "./outside-links.js";
import type { SkillSource } from "./types.js";

async function warnOnDuplicateSkillNames(
  sources: SkillSource[],
): Promise<void> {
  const { duplicateNames } = await buildSkillCatalog(sources);
  if (duplicateNames.length === 0) return;
  console.warn(`${SKILL_NAME_COLLISION_WARNING} ${duplicateNames.join(", ")}`);
}

async function warnOnSkillsLinkedOutside(
  sources: SkillSource[],
): Promise<void> {
  const linked = await Promise.all(
    sources.map(async (source) =>
      [...(await skillsLinkedOutside(source))].map((name) =>
        path.join(source.dir, name),
      ),
    ),
  );
  const paths = linked.flat();
  if (paths.length === 0) return;
  console.warn(`${SKILL_OUTSIDE_LINK_WARNING} ${paths.join(", ")}`);
}

/** Names in the log the skills of these sources that no agent gets. */
export async function warnAboutSkills(sources: SkillSource[]): Promise<void> {
  await warnOnDuplicateSkillNames(sources);
  await warnOnSkillsLinkedOutside(sources);
}
