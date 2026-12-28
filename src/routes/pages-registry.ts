import {
  Controller,
  Get,
  type HTTPResult,
  Parameter,
} from "@antelopejs/interface-api";
import { ROUTE_PREFIX } from "../constants/module";
import { SIDECAR_AUTH_HEADER } from "../constants/sidecar";
import { findPageFiles } from "../page-files";
import { listPagesRegistry } from "../pages-registry";
import type { PagesRegistryEntry } from "../types/pages-registry";
import { isSidecarRequest, sidecarForbidden } from "./sidecar-auth";

/**
 * The runtime registry has no file path (it knows route/id/module only). The
 * Builder enriches each entry with the real source file it
 * resolves from its own scan, keyed by route — so page-file tools work for every
 * page.
 */
async function withBuilderFilepaths(
  entries: PagesRegistryEntry[],
): Promise<PagesRegistryEntry[]> {
  try {
    const files = await findPageFiles(entries.map((entry) => entry.path));
    return entries.map((entry) => ({
      ...entry,
      filepath: files.get(entry.path) ?? entry.filepath,
    }));
  } catch {
    return entries;
  }
}

export class AIPagesRegistryController extends Controller(ROUTE_PREFIX) {
  @Get("/pages-registry")
  async pagesRegistry(
    @Parameter(SIDECAR_AUTH_HEADER, "header") token?: string,
  ): Promise<PagesRegistryEntry[] | HTTPResult> {
    if (!isSidecarRequest(token)) return sidecarForbidden();
    return withBuilderFilepaths(listPagesRegistry());
  }
}
