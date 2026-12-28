const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { beforeEach, test } = require("node:test");
const { HTTPResult } = require("@antelopejs/interface-api");
const { z } = require("zod");
const { installRequireMocks } = require("./helpers/require-mocks.cjs");

const DIST_DIR = path.resolve(__dirname, "../dist");
const TOKEN = "sidecar-service-token";
const EntriesSchema = z.array(
  z.object({ path: z.string(), filepath: z.string().optional() }),
);
const LONG_AGO = new Date("2026-01-01T00:00:00Z");

/** @type {Map<{ fullId: string, fullSlug: string }, unknown>} */
const registered = new Map();
/** The page each source file declares, as the builder's scan finds them. @type {Map<string, string>} */
const sources = new Map();
let scans = 0;

/** @param {string} name */
const file = (name) => path.join(process.cwd(), name);

/**
 * Declares the page of `route` in the source file `name`, last written at `writtenAt`.
 * @param {string} route
 * @param {string} name
 * @param {Date} [writtenAt]
 */
function declare(route, name, writtenAt = LONG_AGO) {
  fs.writeFileSync(file(name), route);
  fs.utimesSync(file(name), writtenAt, writtenAt);
  sources.set(name, route);
}

/** @param {string} route */
const register = (route) =>
  registered.set({ fullId: route, fullSlug: route }, undefined);

/** Loads the route as a DMS that just started does: with nothing in memory. */
function startDms() {
  const decorator = () => () => undefined;
  const restoreRequire = installRequireMocks(
    new Map([
      [
        "@antelopejs/interface-api",
        {
          HTTPResult,
          Controller: () => class {},
          Get: decorator,
          Parameter: decorator,
        },
      ],
      [
        "@antelopejs/interface-dms-builder",
        {
          ListPages: async () => {
            scans += 1;
            return [...sources].map(([name, ref]) => ({
              ref,
              filepath: file(name),
            }));
          },
        },
      ],
      [
        "@antelopejs/interface-dms/page",
        { internal: { RegisterPage: { registered } } },
      ],
      ["../lifecycle/spawn-sidecar", { getSidecarToken: () => TOKEN }],
    ]),
  );
  try {
    for (const loaded of Object.keys(require.cache)) {
      if (loaded.startsWith(DIST_DIR)) delete require.cache[loaded];
    }
    const {
      AIPagesRegistryController,
    } = require("../dist/routes/pages-registry.js");
    const controller = new AIPagesRegistryController();
    return async () =>
      Object.fromEntries(
        EntriesSchema.parse(await controller.pagesRegistry(TOKEN)).map(
          (entry) => [entry.path, entry.filepath],
        ),
      );
  } finally {
    restoreRequire();
  }
}

beforeEach(() => {
  process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "pages-registry-")));
  registered.clear();
  sources.clear();
  scans = 0;
  declare("/orders", "orders.ts");
  register("/orders");
  register("/users");
});

void test("a restarted DMS answers the files of unchanged pages without a scan", async () => {
  const expected = { "/orders": file("orders.ts"), "/users": undefined };
  assert.deepEqual(await startDms()(), expected);
  const list = startDms();
  assert.deepEqual(await list(), expected);
  assert.deepEqual(await list(), expected);
  assert.equal(scans, 1);
});

void test("a page that moved to another file is found there", async () => {
  const list = startDms();
  await list();
  fs.rmSync(file("orders.ts"));
  sources.delete("orders.ts");
  declare("/orders", "sales.ts");
  assert.equal((await list())["/orders"], file("sales.ts"));
});

void test("a page that left a file which still exists is found in its new one", async () => {
  const list = startDms();
  await list();
  declare("/other", "orders.ts", new Date("2026-02-01T00:00:00Z"));
  declare("/orders", "sales.ts");
  assert.equal((await list())["/orders"], file("sales.ts"));
});

void test("a page missing from its source for a while is found once it is back (fails a list that remembers it as having no file)", async () => {
  await startDms()();
  sources.delete("orders.ts");
  fs.utimesSync(file("orders.ts"), LONG_AGO, new Date("2026-02-01T00:00:00Z"));
  const list = startDms();
  assert.equal((await list())["/orders"], undefined);
  assert.equal((await list())["/orders"], undefined);
  declare("/orders", "orders.ts");
  assert.equal((await startDms()())["/orders"], file("orders.ts"));
});

void test("a new page is found beside the known ones", async () => {
  await startDms()();
  declare("/invoices", "invoices.ts");
  register("/invoices");
  assert.deepEqual(await startDms()(), {
    "/orders": file("orders.ts"),
    "/users": undefined,
    "/invoices": file("invoices.ts"),
  });
});

void test("a file written while the scan ran is scanned again", async () => {
  declare("/orders", "orders.ts", new Date(Date.now() + 1_000));
  const list = startDms();
  await list();
  await list();
  assert.equal(scans, 2);
});

void test("an unreadable stored list is scanned again", async () => {
  await startDms()();
  fs.writeFileSync(
    file("node_modules/.cache/dms-assistant/page-files.json"),
    '{"/orders":',
  );
  assert.equal((await startDms()())["/orders"], file("orders.ts"));
  assert.equal(scans, 2);
});
