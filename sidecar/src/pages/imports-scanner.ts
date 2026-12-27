import type { Dirent } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  IMPORT_REGEX_GLOBAL,
  SCAN_EXTENSIONS,
  SCAN_IGNORE_DIRS,
} from "../constants/pages.js";

export interface ScanResult {
  importersByFile: Map<string, string[]>;
}

export interface ImportsScanner {
  scan(rootDir: string): Promise<ScanResult>;
}

/** Few enough that a large project never runs out of file handles. */
const FILES_READ_AT_ONCE = 32;
const IGNORE_DIR_SET: ReadonlySet<string> = new Set(SCAN_IGNORE_DIRS);
const EXTENSION_SET: ReadonlySet<string> = new Set(SCAN_EXTENSIONS);

function hasScannableExtension(filename: string): boolean {
  return EXTENSION_SET.has(path.extname(filename));
}

function isIgnoredDir(name: string): boolean {
  return IGNORE_DIR_SET.has(name) || name.startsWith(".");
}

/** What the walk saw: each folder it could read, with its entries by name. */
type Listing = Map<string, Map<string, Dirent>>;

async function listDir(dir: string): Promise<Dirent[]> {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function isDirectory(targetPath: string): Promise<boolean> {
  try {
    const stats = await stat(targetPath);
    return stats.isDirectory();
  } catch {
    return false;
  }
}

async function walkInto(
  current: string,
  files: string[],
  listing: Listing,
): Promise<void> {
  const entries = await listDir(current);
  if (entries.length > 0) {
    listing.set(current, new Map(entries.map((entry) => [entry.name, entry])));
  }
  for (const entry of entries) {
    const full = path.join(current, entry.name);
    const isDir = entry.isSymbolicLink()
      ? await isDirectory(full)
      : entry.isDirectory();
    if (isDir) {
      if (isIgnoredDir(entry.name)) continue;
      await walkInto(full, files, listing);
      continue;
    }
    if (hasScannableExtension(entry.name)) files.push(full);
  }
}

function extractImportSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  IMPORT_REGEX_GLOBAL.lastIndex = 0;
  let match: RegExpExecArray | null = IMPORT_REGEX_GLOBAL.exec(source);
  while (match !== null) {
    const spec = match[1] ?? match[2];
    if (spec !== undefined) specifiers.push(spec);
    match = IMPORT_REGEX_GLOBAL.exec(source);
  }
  return specifiers;
}

function isRelativeSpecifier(spec: string): boolean {
  return spec.startsWith(".") || spec.startsWith("/");
}

/** Whether the walk listed the path's folder and found nothing under its name. */
function isKnownMissing(listing: Listing, targetPath: string): boolean {
  const entries = listing.get(path.dirname(targetPath));
  return entries !== undefined && !entries.has(path.basename(targetPath));
}

/** Asks the disk only about a link, or a path in a folder the walk did not enter. */
async function isFile(listing: Listing, targetPath: string): Promise<boolean> {
  if (isKnownMissing(listing, targetPath)) return false;
  const entry = listing
    .get(path.dirname(targetPath))
    ?.get(path.basename(targetPath));
  if (entry !== undefined && !entry.isSymbolicLink()) return entry.isFile();
  try {
    const stats = await stat(targetPath);
    return stats.isFile();
  } catch {
    return false;
  }
}

function candidatePathsFor(listing: Listing, resolvedBase: string): string[] {
  const typescriptSource = resolvedBase.replace(/\.js$/, ".ts");
  const direct = SCAN_EXTENSIONS.map((ext) => `${resolvedBase}${ext}`);
  if (isKnownMissing(listing, resolvedBase)) {
    return [typescriptSource, ...direct];
  }
  const indexed = SCAN_EXTENSIONS.map((ext) =>
    path.join(resolvedBase, `index${ext}`),
  );
  return [resolvedBase, typescriptSource, ...direct, ...indexed];
}

async function resolveSpecifier(
  fromFile: string,
  spec: string,
  listing: Listing,
): Promise<string | null> {
  if (!isRelativeSpecifier(spec)) return null;
  const base = path.resolve(path.dirname(fromFile), spec);
  for (const candidate of candidatePathsFor(listing, base)) {
    if (await isFile(listing, candidate)) return candidate;
  }
  return null;
}

function appendImporter(
  map: Map<string, string[]>,
  target: string,
  importer: string,
): void {
  const existing = map.get(target);
  if (existing === undefined) {
    map.set(target, [importer]);
    return;
  }
  if (existing.includes(importer)) return;
  existing.push(importer);
}

async function readFileSafe(filePath: string): Promise<string> {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return "";
  }
}

async function indexFileImports(
  filePath: string,
  source: string,
  importersByFile: Map<string, string[]>,
  listing: Listing,
): Promise<void> {
  const specs = extractImportSpecifiers(source);
  for (const spec of specs) {
    const resolved = await resolveSpecifier(filePath, spec, listing);
    if (resolved === null) continue;
    appendImporter(importersByFile, resolved, filePath);
  }
}

export async function scanImports(rootDir: string): Promise<ScanResult> {
  const files: string[] = [];
  const listing: Listing = new Map();
  await walkInto(rootDir, files, listing);
  const importersByFile = new Map<string, string[]>();
  for (let start = 0; start < files.length; start += FILES_READ_AT_ONCE) {
    const batch = files.slice(start, start + FILES_READ_AT_ONCE);
    const sources = await Promise.all(batch.map(readFileSafe));
    for (const [index, file] of batch.entries()) {
      await indexFileImports(
        file,
        sources[index] ?? "",
        importersByFile,
        listing,
      );
    }
  }
  return { importersByFile };
}
