import path from "node:path";
import type { SdkPluginConfig } from "@anthropic-ai/claude-agent-sdk";
import { SKILL_PLUGIN_WRAPPER_DIR } from "../../constants/claude.js";
import { STATE_DIR_SEGMENTS } from "../../constants/paths.js";
import {
  buildSkillCatalog,
  firstOfEachName,
} from "../../skills/build-catalog.js";
import { ensurePluginWrapper } from "../../skills/plugin-wrapper.js";
import type { SkillSource } from "../../skills/types.js";

/**
 * The plugins + explicit allowlist needed to load module/local skills. Built
 * once per session: a flipped `allowLocalSkills` only affects sessions created
 * afterwards — live conversations keep their loadout.
 */
export interface SkillLoadout {
  plugins: SdkPluginConfig[];
  skills: string[];
}

/**
 * Resolves the skill sources, synthesizes their plugin wrappers, and returns the
 * SDK plugins + the explicit `plugin:skill` allowlist. Returns undefined when
 * there are no loadable skills so the options omit `plugins`/`skills` entirely.
 * Never returns `skills: 'all'`, which leaks every machine skill into context.
 */
export async function buildSkillLoadout(
  sources: readonly SkillSource[],
  hostProjectRoot: string,
): Promise<SkillLoadout | undefined> {
  if (sources.length === 0) return undefined;
  const base = path.join(
    hostProjectRoot,
    ...STATE_DIR_SEGMENTS,
    SKILL_PLUGIN_WRAPPER_DIR,
  );
  const wrappers = await Promise.all(
    sources.map((s) => ensurePluginWrapper(s, base)),
  );
  const catalog = await buildSkillCatalog(sources);
  if (catalog.items.length === 0) return undefined;
  return {
    plugins: wrappers.map((w) => ({
      type: "local" as const,
      path: w.pluginPath,
    })),
    skills: firstOfEachName(catalog.items).map((i) => i.id),
  };
}
