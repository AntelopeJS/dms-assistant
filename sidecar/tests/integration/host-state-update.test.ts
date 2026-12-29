import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatHostContext } from "../../src/agent/host-context.js";
import { UNKNOWN_PAGE_PATH } from "../../src/constants/host-state.js";
import { buildGetCurrentPageTool } from "../../src/mcp/tools/get-current-page.js";
import { createPageFilepathResolver } from "../../src/pages/page-filepath.js";
import type { RegistryClient } from "../../src/pages/registry-client.js";
import type { PagesRegistryEntry } from "../../src/pages/types.js";
import { createHostState } from "../../src/state/host-state.js";
import {
  type HostWsServerHandle,
  startHostWsServer,
} from "../helpers/host-ws-harness.js";
import { HOST_ROOT } from "../helpers/ws-harness.js";

const CLIENT_TOKEN = "host-state-test-credential";
const TMP_PREFIX = "dms-assistant-host-state-";
const SETTLE_DELAY_MS = 50;
const ABOUT_FILE = "pages/about.vue";
const REGISTERED_PAGES: PagesRegistryEntry[] = [
  { id: "about", path: "/about", filepath: ABOUT_FILE, moduleId: "app" },
];

function settle(): Promise<void> {
  return new Promise((resolveSettle) =>
    setTimeout(resolveSettle, SETTLE_DELAY_MS),
  );
}

describe("host_state_update WS message", () => {
  let handle: HostWsServerHandle;

  beforeEach(async () => {
    const registry: RegistryClient = {
      getRegistry: async () => REGISTERED_PAGES,
      getStaleSinceMs: () => null,
      invalidate: () => {},
    };
    handle = await startHostWsServer({
      tmpPrefix: TMP_PREFIX,
      clientToken: CLIENT_TOKEN,
      registry,
      hostState: createHostState({
        resolveFilepath: createPageFilepathResolver(registry, HOST_ROOT),
      }),
    });
  });

  afterEach(async () => {
    await handle.close();
  });

  it("records the reported title and the source file resolved from the route", async () => {
    const client = await handle.openClient();
    client.send(
      JSON.stringify({
        type: "host_state_update",
        currentPage: {
          path: "/about",
          filepath: "pages/spoofed.vue",
          title: "About",
        },
      }),
    );
    await settle();
    client.close();
    const resolvedFile = resolve(HOST_ROOT, ABOUT_FILE);
    expect(handle.hostState.getCurrentPage(null)).toEqual({
      path: "/about",
      title: "About",
      filepath: resolvedFile,
    });
    const block = formatHostContext(
      handle.hostState.getCurrentPage(null),
      "vibe",
    );
    expect(block).toContain("page: /about");
    expect(block).toContain("title: About");
    expect(block).toContain(`file: ${resolvedFile}`);
  });

  it("get_current_page tool reports the latest pushed state", async () => {
    const client = await handle.openClient();
    client.send(
      JSON.stringify({
        type: "host_state_update",
        currentPage: { path: "/dashboard" },
      }),
    );
    await settle();
    client.close();
    const toolDef = buildGetCurrentPageTool(() =>
      handle.hostState.getCurrentPage(null),
    );
    const result = await toolDef.handler({});
    const text = result.content[0]?.text ?? "";
    expect(JSON.parse(text)).toEqual({ path: "/dashboard" });
  });

  it("returns the unknown page when no host_state_update arrived yet", async () => {
    const toolDef = buildGetCurrentPageTool(() =>
      handle.hostState.getCurrentPage(null),
    );
    const result = await toolDef.handler({});
    const text = result.content[0]?.text ?? "";
    expect(JSON.parse(text)).toEqual({ path: UNKNOWN_PAGE_PATH });
  });
});
