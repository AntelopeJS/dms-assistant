import { randomUUID } from "node:crypto";
import {
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import {
  ACP_LOG_PREFIX,
  ACP_SETTINGS_FILE_MODE,
  ACP_SETTINGS_FILE_NAME,
} from "../../constants/acp.js";
import type { AcpSettingsObject } from "../../constants/acp-agents.js";
import { WINDOWS_PLATFORM } from "../../constants/codex.js";
import { mergeSwitch, parseSettingsFile } from "./settings-file.js";

const NOT_FOUND = "ENOENT";
const TEMP_SUFFIX_LENGTH = 8;
const WINDOWS_NAMESPACE_PREFIX = "\\\\?\\";

export interface LinkedFolderInput {
  /** The owner's folder of the agent, read and never changed. */
  ownerFolder: string;
  /** The folder the agent is started on instead. */
  linkedFolder: string;
  /** Merged over the owner's `settings.json`. */
  settings: AcpSettingsObject;
  /** The entries that hold the agent's sessions, kept when the agent made them. */
  sessionEntries: readonly string[];
  platform: NodeJS.Platform;
}

function isMissing(error: NodeJS.ErrnoException): boolean {
  return error.code === NOT_FOUND;
}

/** Answers a failed read with the fallback when the file is not there, and rethrows any other failure. */
function whenMissing<T>(fallback: T): (error: NodeJS.ErrnoException) => T {
  return (error) => {
    if (isMissing(error)) return fallback;
    throw error;
  };
}

function lstatOrUndefined(file: string) {
  return lstat(file).catch(whenMissing(undefined));
}

function sameLocation(left: string, right: string): boolean {
  const bare = (file: string) =>
    path
      .resolve(file.startsWith(WINDOWS_NAMESPACE_PREFIX) ? file.slice(4) : file)
      .replace(/[\\/]+$/, "");
  return bare(left) === bare(right);
}

/** Whether the entry is already a link to the target: a symlink or junction naming it, or a hard link of the same file. */
async function isLinkTo(entry: string, target: string): Promise<boolean> {
  const found = await lstatOrUndefined(entry);
  if (found === undefined) return false;
  if (found.isSymbolicLink()) {
    const named = await readlink(entry);
    return sameLocation(path.resolve(path.dirname(entry), named), target);
  }
  const owner = await stat(target).catch(() => undefined);
  return (
    owner !== undefined &&
    found.isFile() &&
    found.ino !== 0 &&
    found.ino === owner.ino &&
    found.dev === owner.dev
  );
}

async function createLink(
  target: string,
  entry: string,
  platform: NodeJS.Platform,
): Promise<boolean> {
  if (platform !== WINDOWS_PLATFORM) {
    await symlink(target, entry);
    return true;
  }
  if ((await stat(target)).isDirectory()) {
    await symlink(target, entry, "junction");
    return true;
  }
  try {
    await symlink(target, entry, "file");
    return true;
  } catch {
    try {
      await link(target, entry);
      return true;
    } catch {
      return false;
    }
  }
}

/** Puts the link in place under a temporary name first, so a reader never sees a missing entry where a link was. */
async function replaceWithLink(
  target: string,
  entry: string,
  platform: NodeJS.Platform,
): Promise<void> {
  const temporary = `${entry}.link-${randomUUID().slice(0, TEMP_SUFFIX_LENGTH)}`;
  try {
    if (!(await createLink(target, temporary, platform))) {
      console.warn(
        `${ACP_LOG_PREFIX} cannot link ${target}: the entry is left out of the agent's folder`,
      );
      return;
    }
    const found = await lstatOrUndefined(entry);
    if (
      found !== undefined &&
      (!found.isSymbolicLink() || platform === WINDOWS_PLATFORM)
    ) {
      await rm(entry, { recursive: true, force: true });
    }
    await rename(temporary, entry);
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw error;
  }
}

async function ownerEntries(ownerFolder: string): Promise<string[]> {
  const entries = await readdir(ownerFolder).catch(whenMissing<string[]>([]));
  return entries.filter((name) => name !== ACP_SETTINGS_FILE_NAME);
}

/** Whether the entry holds sessions the agent stored before the owner's folder had that entry. */
async function holdsOwnSessions(
  { linkedFolder, sessionEntries }: LinkedFolderInput,
  name: string,
): Promise<boolean> {
  if (!sessionEntries.includes(name)) return false;
  const found = await lstatOrUndefined(path.join(linkedFolder, name));
  return found !== undefined && !found.isSymbolicLink();
}

async function linkEntries(input: LinkedFolderInput): Promise<void> {
  for (const name of await ownerEntries(input.ownerFolder)) {
    const target = path.join(input.ownerFolder, name);
    const entry = path.join(input.linkedFolder, name);
    if (await isLinkTo(entry, target)) continue;
    if (await holdsOwnSessions(input, name)) continue;
    await replaceWithLink(target, entry, input.platform);
  }
}

async function readOwnerSettings(file: string): Promise<AcpSettingsObject> {
  const text = await readFile(file, "utf8").catch(whenMissing(undefined));
  if (text === undefined) return {};
  try {
    return parseSettingsFile(text);
  } catch {
    console.warn(
      `${ACP_LOG_PREFIX} ${file} is not a JSON object, so the agent starts on the sidecar's settings alone`,
    );
    return {};
  }
}

async function writeSettings(input: LinkedFolderInput): Promise<void> {
  const owner = await readOwnerSettings(
    path.join(input.ownerFolder, ACP_SETTINGS_FILE_NAME),
  );
  const content = `${JSON.stringify(mergeSwitch(owner, input.settings), null, 2)}\n`;
  const file = path.join(input.linkedFolder, ACP_SETTINGS_FILE_NAME);
  const current = await readFile(file, "utf8").catch(whenMissing(undefined));
  if (current === content) return;
  const temporary = `${file}.tmp-${randomUUID().slice(0, TEMP_SUFFIX_LENGTH)}`;
  try {
    await writeFile(temporary, content, { mode: ACP_SETTINGS_FILE_MODE });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

async function build(input: LinkedFolderInput): Promise<void> {
  await mkdir(input.linkedFolder, { recursive: true });
  if (!sameLocation(input.ownerFolder, input.linkedFolder)) {
    await linkEntries(input);
  }
  await writeSettings(input);
}

const runningBuilds = new Map<string, Promise<void>>();

/**
 * Makes the linked folder an agent can start on in place of the owner's: each
 * entry of the owner's folder but `settings.json` is a link to it, so the
 * sign-in, the sessions and the trusted folders stay the owner's and nothing
 * is copied, and `settings.json` is the owner's with the settings merged over
 * it. Safe to run twice at once, and to run again: builds of one folder run
 * one after the other, because Windows refuses to rename an entry over one
 * another build is replacing; an entry already linked is kept, and so are the
 * sessions the agent stored itself, which the owner's do not hold. Anything
 * else in the place of a link is replaced, and what only the linked folder
 * holds stays.
 */
export function buildLinkedFolder(input: LinkedFolderInput): Promise<void> {
  const key = path.resolve(input.linkedFolder);
  const previous = runningBuilds.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(() => build(input));
  runningBuilds.set(key, current);
  const forget = () => {
    if (runningBuilds.get(key) === current) runningBuilds.delete(key);
  };
  current.then(forget, forget);
  return current;
}
