import os from "node:os";
import {
  CODEX_LOG_PREFIX,
  CODEX_SKILLS_CONFIG_WRITE_METHOD,
  CODEX_SKILLS_EXTRA_ROOTS_METHOD,
  CODEX_SKILLS_LIST_METHOD,
  SAFE_MODE_SKILL_MISSING_WARNING,
} from "../../constants/codex.js";
import { LOCAL_SKILLS_PROVENANCE } from "../../constants/skills.js";
import {
  resolveSkillSources,
  skillReadRoots,
} from "../../skills/resolve-sources.js";
import type { SkillSource } from "../../skills/types.js";
import type { AssistantMode } from "../../state/assistant-mode.js";
import type { AppSettings } from "../../state/settings-types.js";
import { HANDSHAKE } from "./handshake.js";
import type { CodexProcess } from "./process.js";
import {
  buildSkillExtraRoots,
  type ListedSkillsEntry,
  isSafeModeSkillIndexed,
  listedSkillPaths,
  type SkillNeutralizationInput,
  selectSkillsToDisable,
  skillsListResponseSchema,
  withRealRoots,
} from "./skills.js";

/** What the skill setup reads of the provider's options. */
export interface SkillSetupOptions {
  skillDirs?: SkillSource[];
  profile?: AssistantMode;
}

async function disableForeignSkills(
  process: CodexProcess,
  listed: readonly ListedSkillsEntry[],
  input: SkillNeutralizationInput,
): Promise<void> {
  for (const params of selectSkillsToDisable(listed, input)) {
    await process.client.request(
      CODEX_SKILLS_CONFIG_WRITE_METHOD,
      params,
      HANDSHAKE,
    );
  }
}

function warnIfSafeModeSkillMissing(isIndexed: boolean): void {
  if (isIndexed) return;
  console.warn(`${CODEX_LOG_PREFIX} ${SAFE_MODE_SKILL_MISSING_WARNING}`);
}

/** The skill sources of a session: none for Analyst. */
function skillSourcesOf(
  options: SkillSetupOptions,
  settings: AppSettings,
): SkillSource[] {
  if (options.profile === "analyst") return [];
  return resolveSkillSources(
    options.skillDirs ?? [],
    settings.allowLocalSkills,
    os.homedir(),
  );
}

/** The folders a session's commands read its skills from. */
export function sessionSkillRoots(
  options: SkillSetupOptions,
  settings: AppSettings,
): Promise<string[]> {
  return skillReadRoots(skillSourcesOf(options, settings));
}

/** Hands Codex the extra roots, then reads the resulting index back. */
async function indexSkills(
  process: CodexProcess,
  extraRoots: string[],
): Promise<ListedSkillsEntry[]> {
  if (extraRoots.length > 0) {
    await process.client.request(
      CODEX_SKILLS_EXTRA_ROOTS_METHOD,
      { extraRoots },
      HANDSHAKE,
    );
  }
  const listed = await process.client.requestDecoded(
    skillsListResponseSchema,
    CODEX_SKILLS_LIST_METHOD,
    {},
    HANDSHAKE,
  );
  return listed.data;
}

/**
 * The skills Codex lists before it knows any package's folder: those the user
 * allowed with `allowLocalSkills`, and none that a link in a package adds.
 */
async function localSkillPaths(
  process: CodexProcess,
  sources: readonly SkillSource[],
): Promise<Set<string>> {
  const local = sources.filter(
    ({ module }) => module === LOCAL_SKILLS_PROVENANCE,
  );
  if (local.length === 0) return new Set();
  return listedSkillPaths(
    await indexSkills(process, buildSkillExtraRoots(local)),
  );
}

/**
 * Two passes, as the protocol requires: extra roots go in, the resulting index
 * is read back, and everything that is not ours is switched off before the
 * first turn. Resolves with whether the safe-mode skill made the index.
 * Analyst gets no skill at all: none of ours, and every listed one disabled.
 */
export async function configureSkills(
  process: CodexProcess,
  options: SkillSetupOptions,
  settings: AppSettings,
): Promise<boolean> {
  const isAnalyst = options.profile === "analyst";
  const sources = skillSourcesOf(options, settings);
  const allowed = await localSkillPaths(process, sources);
  const extraRoots = buildSkillExtraRoots(sources);
  const listed = await indexSkills(process, extraRoots);
  await disableForeignSkills(process, listed, {
    extraRoots: await withRealRoots(extraRoots),
    localSkillPaths: allowed,
  });
  const isIndexed = isSafeModeSkillIndexed(listed);
  if (!isAnalyst) warnIfSafeModeSkillMissing(isIndexed);
  return isIndexed;
}
