import { cp, mkdir, readdir, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { PLATFORM_WINDOWS } from "../constants/platform.js";
import { skillsLinkedOutside } from "./outside-links.js";
import type { SkillSource } from "./types.js";

const PLUGIN_MANIFEST_DIR = ".claude-plugin";
const PLUGIN_MANIFEST_FILE = "plugin.json";
const PLUGIN_SKILLS_DIR = "skills";
const PLUGIN_VERSION = "0.0.1";
const PLUGIN_DESCRIPTION = "dms-assistant skill bundle";

/** The last write of each plugin folder, settled or not. */
const lastWrites = new Map<string, Promise<unknown>>();

export interface PluginWrapper {
  pluginPath: string;
  pluginName: string;
}

/**
 * Derives the on-disk folder name, sanitized for filesystem safety. The
 * plugin.json `name` is the module verbatim: it becomes the `plugin:skill`
 * namespace and must match the catalog id (`module:name`) so the loader
 * allowlist lines up.
 */
function sanitizeFolder(module: string): string {
  const cleaned = module.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
  const trimmed = cleaned.replace(/^-+|-+$/g, "");
  return trimmed.length > 0 ? trimmed : "skills";
}

/**
 * Links a file or a directory. Platforms or filesystems without symlink support
 * fall back to a copy so the SDK can still discover the skills under
 * `<wrapper>/skills`.
 */
async function link(target: string, linkPath: string): Promise<void> {
  const type = process.platform === PLATFORM_WINDOWS ? "junction" : "dir";
  try {
    await symlink(target, linkPath, type);
  } catch {
    await cp(target, linkPath, { recursive: true });
  }
}

/**
 * Links the skills directory into the wrapper, or, when a link takes some of its
 * entries outside, each of the others: the SDK runs any skill it finds there
 * when the user types its `/plugin:skill` name, on the allowlist or not.
 */
async function linkSkills(
  source: SkillSource,
  linkPath: string,
): Promise<void> {
  await rm(linkPath, { recursive: true, force: true });
  const outside = await skillsLinkedOutside(source);
  if (outside.size === 0) return link(source.dir, linkPath);
  await mkdir(linkPath);
  for (const name of await readdir(source.dir)) {
    if (outside.has(name)) continue;
    await link(path.join(source.dir, name), path.join(linkPath, name));
  }
}

/**
 * Contributors ship bare skill dirs, but the SDK loads skills via *plugins*.
 * This synthesizes a minimal local-plugin dir (`.claude-plugin/plugin.json` + a
 * `skills` link to the source) so the dir can be passed as a local plugin.
 * Idempotent: safe to call on every prompt, and by two sessions at once, whose
 * writes of one folder run one after the other.
 */
export function ensurePluginWrapper(
  source: SkillSource,
  baseDir: string,
): Promise<PluginWrapper> {
  const pluginPath = path.join(baseDir, sanitizeFolder(source.module));
  const write = (lastWrites.get(pluginPath) ?? Promise.resolve()).then(() =>
    writePluginWrapper(source, pluginPath),
  );
  lastWrites.set(
    pluginPath,
    write.catch(() => undefined),
  );
  return write;
}

async function writePluginWrapper(
  source: SkillSource,
  pluginPath: string,
): Promise<PluginWrapper> {
  const manifestDir = path.join(pluginPath, PLUGIN_MANIFEST_DIR);
  await mkdir(manifestDir, { recursive: true });
  const manifest = {
    name: source.module,
    version: PLUGIN_VERSION,
    description: PLUGIN_DESCRIPTION,
  };
  await writeFile(
    path.join(manifestDir, PLUGIN_MANIFEST_FILE),
    JSON.stringify(manifest, null, 2),
    "utf8",
  );
  await linkSkills(source, path.join(pluginPath, PLUGIN_SKILLS_DIR));
  return { pluginPath, pluginName: source.module };
}
