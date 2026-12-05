import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseSkillFile } from "./frontmatter.js";
import type { SkillSource } from "./types.js";

export interface SkillCatalogItem {
  id: string;
  name: string;
  description: string;
  icon?: string;
  category?: string;
  tags: string[];
  provenance: string;
  body: string;
  /** The absolute folder of the skill, the one that holds its SKILL.md and the files it names. */
  dir: string;
}

export interface SkillCatalog {
  items: SkillCatalogItem[];
  /**
   * Names contributed by more than one module. Both providers load the first
   * source's copy only (see `firstOfEachName` and the Codex path's
   * `selectSkillsToDisable`), so the later copies silently disappear from the
   * agent's index.
   */
  duplicateNames: string[];
}

/**
 * Reads every `<name>/SKILL.md` under a source directory. Symlinked skill
 * directories are accepted too: `~/.claude/skills` entries are commonly
 * symlinks (e.g. into a shared `~/.agents/skills`), and `withFileTypes`
 * reports those as symlinks, not directories. A bad target just fails the
 * SKILL.md read and is skipped. The id is `module:name`, the same string the
 * loader's `skills` allowlist needs (`plugin:skill`, plugin name = module), so
 * the two must stay in lockstep.
 */
async function scanDir(src: SkillSource): Promise<SkillCatalogItem[]> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await readdir(src.dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const items: SkillCatalogItem[] = [];
  for (const e of entries) {
    if (!e.isDirectory() && !e.isSymbolicLink()) continue;
    const dir = path.join(src.dir, e.name);
    const file = path.join(dir, "SKILL.md");
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch {
      continue;
    }
    const parsed = parseSkillFile(raw);
    if (parsed === null) continue;
    items.push({
      id: `${src.module}:${parsed.name}`,
      provenance: src.module,
      dir,
      ...parsed,
    });
  }
  return items;
}

export function findDuplicateSkillNames(
  items: readonly SkillCatalogItem[],
): string[] {
  const seen = new Set<string>();
  const duplicated = new Set<string>();
  for (const item of items) {
    if (seen.has(item.name)) duplicated.add(item.name);
    seen.add(item.name);
  }
  return [...duplicated];
}

/** The first item of each name, in source order: the copy the agent loads when sources share a name. */
export function firstOfEachName(
  items: readonly SkillCatalogItem[],
): SkillCatalogItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.name)) return false;
    seen.add(item.name);
    return true;
  });
}

function sameSkillKey(item: SkillCatalogItem): string {
  return `${item.name}\u0000${item.body}`;
}

/**
 * Drops the copies of a skill that another source already declared word for
 * word: a package installed both as a module and as a dependency ships the same
 * SKILL.md twice, which is not a conflict the user can act on.
 */
export function withoutIdenticalCopies(
  items: readonly SkillCatalogItem[],
): SkillCatalogItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = sameSkillKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function buildSkillCatalog(
  sources: readonly SkillSource[],
): Promise<SkillCatalog> {
  const nested = await Promise.all(sources.map(scanDir));
  const items = withoutIdenticalCopies(nested.flat());
  return { items, duplicateNames: findDuplicateSkillNames(items) };
}

/**
 * The skills a session loads, in source order: the first copy of each name.
 * Claude's allowlist and the ACP agents' index and `load_skill` tool both come
 * from this list, so the three agree on which copy a name means.
 */
export async function loadedSkills(
  sources: readonly SkillSource[],
): Promise<SkillCatalogItem[]> {
  return firstOfEachName((await buildSkillCatalog(sources)).items);
}
