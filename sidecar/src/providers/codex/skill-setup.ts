import os from "node:os";
import {
  CODEX_HANDSHAKE_TIMEOUT_MS,
  CODEX_LOG_PREFIX,
  CODEX_SKILLS_CONFIG_WRITE_METHOD,
  CODEX_SKILLS_EXTRA_ROOTS_METHOD,
  CODEX_SKILLS_LIST_METHOD,
  SAFE_MODE_SKILL_MISSING_WARNING,
} from "../../constants/codex.js";
import { resolveSkillSources } from "../../skills/resolve-sources.js";
import type { SkillSource } from "../../skills/types.js";
import type { AssistantMode } from "../../state/assistant-mode.js";
import type { AppSettings } from "../../state/settings-types.js";
import type { CodexRequestOptions } from "./client.js";
import type { CodexProcess } from "./process.js";
import {
  buildSkillExtraRoots,
  type ListedSkillsEntry,
  isSafeModeSkillIndexed,
  type SkillNeutralizationInput,
  selectSkillsToDisable,
  skillsListResponseSchema,
} from "./skills.js";

const HANDSHAKE: CodexRequestOptions = {
  timeoutMs: CODEX_HANDSHAKE_TIMEOUT_MS,
};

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
  const sources = isAnalyst
    ? []
    : resolveSkillSources(
        options.skillDirs ?? [],
        settings.allowLocalSkills,
        os.homedir(),
      );
  const extraRoots = buildSkillExtraRoots(sources);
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
  await disableForeignSkills(process, listed.data, {
    extraRoots,
    allowLocalSkills: !isAnalyst && settings.allowLocalSkills,
  });
  const isIndexed = isSafeModeSkillIndexed(listed.data);
  if (!isAnalyst) warnIfSafeModeSkillMissing(isIndexed);
  return isIndexed;
}
