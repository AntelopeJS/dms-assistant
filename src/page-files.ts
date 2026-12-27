import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { ListPages } from "@antelopejs/interface-dms-builder";
import { z } from "zod";
import { PAGE_FILES_FILE_NAME } from "./constants/pages-registry";
import { SIDECAR_CACHE_DIR_SEGMENTS } from "./constants/sidecar";

/**
 * `none` for a route the builder never found a source file for, as the pages of
 * an installed module. `lost` for one it found before: the source may declare
 * the page again, so it is looked for each time.
 */
const PageFilesSchema = z.record(
  z.string(),
  z.union([
    z.object({ filepath: z.string(), mtimeMs: z.number() }),
    z.enum(["none", "lost"]),
  ]),
);

type PageFile = z.infer<typeof PageFilesSchema>[string];
type PageFiles = Map<string, PageFile>;

let known: PageFiles | undefined;

function storePath(): string {
  return path.resolve(...SIDECAR_CACHE_DIR_SEGMENTS, PAGE_FILES_FILE_NAME);
}

async function readStored(): Promise<PageFiles> {
  try {
    const stored: unknown = JSON.parse(await readFile(storePath(), "utf8"));
    return new Map(Object.entries(PageFilesSchema.parse(stored)));
  } catch {
    return new Map();
  }
}

async function store(files: PageFiles): Promise<void> {
  try {
    await mkdir(path.dirname(storePath()), { recursive: true });
    await writeFile(storePath(), JSON.stringify(Object.fromEntries(files)));
  } catch {
    return;
  }
}

async function readMtime(filepath: string): Promise<number | undefined> {
  try {
    return (await stat(filepath)).mtimeMs;
  } catch {
    return undefined;
  }
}

async function isCurrent(files: PageFiles, route: string): Promise<boolean> {
  const file = files.get(route);
  if (file === undefined || file === "lost") return false;
  return file === "none" || (await readMtime(file.filepath)) === file.mtimeMs;
}

/** A file written since the scan began may have been read before that write, so its entry never counts as current. */
async function scan(routes: string[], previous: PageFiles): Promise<PageFiles> {
  const startedAt = Date.now();
  const byRoute = new Map(
    (await ListPages()).map((page) => [page.ref, page.filepath]),
  );
  const entries = routes.map(async (route): Promise<[string, PageFile]> => {
    const filepath = byRoute.get(route);
    if (filepath === undefined) {
      const isNew = (previous.get(route) ?? "none") === "none";
      return [route, isNew ? "none" : "lost"];
    }
    const mtimeMs = (await readMtime(filepath)) ?? startedAt;
    return [
      route,
      {
        filepath: path.relative(process.cwd(), filepath),
        mtimeMs: mtimeMs < startedAt ? mtimeMs : 0,
      },
    ];
  });
  return new Map(await Promise.all(entries));
}

/**
 * The absolute source file of each route's page, for the routes that have one.
 * `ListPages` parses the whole project and answers no other request meanwhile,
 * so its result is kept, across restarts too, until a route is new or the file
 * of one changed.
 */
export async function findPageFiles(
  routes: string[],
): Promise<Map<string, string>> {
  let files = known ?? (await readStored());
  const current = await Promise.all(
    routes.map((route) => isCurrent(files, route)),
  );
  if (current.includes(false)) {
    files = await scan(routes, files);
    await store(files);
  }
  known = files;
  return new Map(
    [...files].flatMap(([route, file]) =>
      file === "none" || file === "lost"
        ? []
        : [[route, path.resolve(file.filepath)] as const],
    ),
  );
}
