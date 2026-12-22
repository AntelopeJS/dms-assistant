const assert = require("node:assert/strict");
const { z } = require("zod");
const path = require("node:path");
const { test } = require("node:test");
const { Component } = require("@antelopejs/interface-dms/component");
const { interceptRequire } = require("./helpers/intercept-require.cjs");
const {
  PAGE_LOCALES,
  isTranslated,
  readLocale,
  translate,
} = require("./helpers/page-locales.cjs");

/**
 * @typedef {import("@antelopejs/interface-dms/page").ModuleInfo} ModuleInfo
 * @typedef {import("@antelopejs/interface-dms/page").MenuOptions} MenuOptions
 * @typedef {import("@antelopejs/interface-dms/component").Component} PageComponent
 * @typedef {import("@antelopejs/interface-dms/component").ComponentInfo} ComponentInfo
 * @typedef {import("@antelopejs/interface-dms/component").ComponentMetadata} ComponentMetadata
 */

const I18N_KEY = /\$dms_assistant\.[A-Za-z0-9_.-]+/g;
const MODULE_PAGES = ["settings", "changes", "activity"];

const TextSchema = z.string();

/**
 * @param {string} id - Id of the page.
 * @param {MenuOptions} menu - Menu entry of the page.
 * @param {ComponentInfo | undefined} layout - Layout of the page.
 */
function pageController(id, menu, layout) {
  class Page {}
  Page.pageId = id;
  Page.menu = menu;
  Page.layout = layout;
  return Page;
}

/**
 * A page class as the AI module registers it: the id, menu and layout come
 * from the controller base, and its own enumerable statics are its components.
 *
 * @typedef {ReturnType<typeof pageController>} RegisteredPage
 */

/**
 * @typedef {import("../src/pages/environment").PagesEnvironment} PagesEnvironment
 */

/** @type {PagesEnvironment} */
const DEVELOPMENT = { development: true, subscription: "machine" };
/** @type {PagesEnvironment[]} */
const ENVIRONMENTS = [
  DEVELOPMENT,
  { development: false, subscription: "server" },
  { development: false, subscription: "member" },
];

/** @param {PagesEnvironment} [environment] - Where the project runs; development by default. */
function loadPages(environment = DEVELOPMENT) {
  /** @type {{ modules: ModuleInfo[]; pages: RegisteredPage[] }} */
  const registered = { modules: [], pages: [] };
  const pageApi = {
    /** @param {ModuleInfo} info - The module being registered. */
    RegisterModule: (info) => registered.modules.push(info),
    RegisterPage:
      () =>
      /** @param {RegisteredPage} target - The page class being registered. */
      (target) => {
        registered.pages.push(target);
      },
    PageController: pageController,
    /**
     * @param {string} id - Id of the category.
     * @param {MenuOptions} options - Its menu entry.
     */
    Category: (id, options) => ({ ...options, id }),
    pagesCategory: { id: "pages", displayName: "$menu.section.pages" },
  };
  const restoreRequire = interceptRequire(
    { "@antelopejs/interface-dms/page": pageApi },
    false,
    module,
  );
  try {
    for (const file of Object.keys(require.cache)) {
      if (file.includes(`${path.sep}dist${path.sep}pages`)) {
        delete require.cache[file];
      }
    }
    require("../dist/pages/environment.js").setPagesEnvironment(environment);
    require("../dist/pages/index.js");
  } finally {
    restoreRequire();
  }
  return registered;
}

const ComponentSchema = z.instanceof(Component);

/**
 * @param {RegisteredPage} page - A registered page.
 * @returns {[string, PageComponent][]} The own static fields of the page that are components, by name.
 */
function staticComponents(page) {
  return Object.entries(page).flatMap((entry) => {
    const component = ComponentSchema.safeParse(entry[1]);
    return component.success ? [[entry[0], component.data]] : [];
  });
}

/**
 * @param {RegisteredPage} page - A registered page.
 * @param {string} field - Name of the static field.
 */
function staticComponent(page, field) {
  const found = staticComponents(page).find(([key]) => key === field);
  assert.ok(found, `${page.pageId} declares ${field}`);
  return found[1];
}

/**
 * @typedef {{ path: string; metadata: ComponentMetadata }} Position
 */

/**
 * @param {string} prefix - Path of the component.
 * @param {PageComponent} component - The component to visit, then its children.
 * @param {Position[]} positions - Receives each position visited.
 */
async function collectPositions(prefix, component, positions) {
  positions.push({ path: prefix, metadata: component.metadata });
  const info = await component.componentInfo;
  for (const child of info.children ?? []) {
    await collectPositions(`${prefix}.${child.id}`, child.component, positions);
  }
}

const ContainerSchema = z.union([
  z.array(z.unknown()),
  z.record(z.string(), z.unknown()),
]);

/**
 * @param {unknown} value - A node of a serialized tree.
 * @param {Set<string>} keys - Receives each `$dms_assistant` key found.
 */
function collectKeys(value, keys) {
  const text = TextSchema.safeParse(value);
  if (text.success) {
    for (const match of text.data.matchAll(I18N_KEY)) keys.add(match[0]);
    return;
  }
  const container = ContainerSchema.safeParse(value);
  if (container.success) {
    for (const entry of Object.values(container.data)) {
      collectKeys(entry, keys);
    }
  }
}

const OrderSchema = z.number();

void test("registers the three AI pages, in order, with translated menu entries", () => {
  const { modules, pages } = loadPages();
  assert.equal(modules.length, 1);
  assert.equal(modules[0].id, "ai");
  assert.equal(modules[0].landingPage, "settings");
  const modulePages = pages.filter((page) => page.menu.module === "ai");
  const sorted = [...modulePages].sort(
    (a, b) => OrderSchema.parse(a.menu.order) - OrderSchema.parse(b.menu.order),
  );
  assert.deepEqual(
    sorted.map((page) => page.pageId),
    MODULE_PAGES,
  );
  for (const page of pages) {
    assert.match(page.menu.displayName, /^\$dms_assistant\.pages\./);
    assert.match(page.menu.description ?? "", /^\$dms_assistant\.pages\./);
    assert.ok(page.menu.icon, `${page.pageId} has an icon`);
  }
});

const MenuPermissionSchema = z.looseObject({ id: z.string() });
const AssistantCategorySchema = z.looseObject({
  id: z.string(),
  displayName: z.string(),
  permission: MenuPermissionSchema,
  category: z.looseObject({ id: z.string() }),
});

void test("opens the Prompts page outside the module, in an Assistant entry both guarded by the assistant permission alone (fails a page left owner-only in the module, or whose blocks need grants of their own)", () => {
  const prompts = findPage(loadPages().pages, "prompts");
  assert.equal(prompts.menu.module, undefined);
  assert.notEqual(prompts.menu.ownerOnly, true);
  assert.equal(
    MenuPermissionSchema.parse(prompts.menu.permission).id,
    "ai.assistant",
  );
  assert.equal(prompts.menu.noComponentPermissions, true);
  const category = AssistantCategorySchema.parse(prompts.menu.category);
  assert.deepEqual(
    [category.id, category.permission.id, category.category.id],
    ["assistant", "ai.assistant", "pages"],
  );
  for (const locale of PAGE_LOCALES.map(readLocale)) {
    assert.ok(isTranslated(locale, category.displayName));
  }
});

void test("titles every block and child of the AI pages for the role editor", async () => {
  const locales = PAGE_LOCALES.map(readLocale);
  for (const { pages } of ENVIRONMENTS.map(loadPages)) {
    for (const page of pages) {
      /** @type {Position[]} */
      const positions = [];
      for (const [key, component] of staticComponents(page)) {
        await collectPositions(`${page.pageId}.${key}`, component, positions);
      }
      assert.ok(positions.length > 0, `${page.pageId} declares blocks`);
      for (const { path: where, metadata } of positions) {
        assert.match(metadata.name, /^\$dms_assistant\.blocks\./, where);
        const description = metadata.description ?? "";
        assert.match(description, /^\$dms_assistant\.blocks\./, where);
        assert.ok(metadata.icon, `${where} has an icon`);
        for (const locale of locales) {
          assert.ok(isTranslated(locale, metadata.name), where);
          assert.ok(isTranslated(locale, description), where);
        }
      }
    }
  }
});

void test("translates every $dms_assistant key the AI pages serve, in English and French", async () => {
  /** @type {Set<string>} */
  const keys = new Set();
  for (const { modules, pages } of ENVIRONMENTS.map(loadPages)) {
    collectKeys(modules, keys);
    for (const page of pages) {
      collectKeys(page.menu, keys);
      collectKeys(page.layout, keys);
      for (const [, component] of staticComponents(page)) {
        collectKeys(await component.serialize(), keys);
      }
    }
  }
  assert.ok(keys.size > 0);
  for (const file of PAGE_LOCALES) {
    const locale = readLocale(file);
    const missing = [...keys].filter((key) => !isTranslated(locale, key));
    assert.deepEqual(missing, [], file);
  }
});

/** The Settings page's blocks, top to bottom, by where the project runs and whose subscription the agent uses. */
const SETTINGS_BLOCKS = [
  [
    DEVELOPMENT,
    [
      "attention",
      "connect",
      "settings",
      "connection",
      "guardRails",
      "builder",
      "usage",
    ],
  ],
  [
    { development: false, subscription: "server" },
    ["attention", "settings", "connection", "usage"],
  ],
  [
    { development: false, subscription: "member" },
    ["attention", "settings", "usage"],
  ],
];

void test("lays the Settings page out as State, Connect, AI agent, Connection, Guard rails, Builder and Usage, the Connection only on a server's or the machine's subscription and the connect block, guard rails and Builder in development only (fails a page that shows a member a Connection, or production the connect block or the guard rails)", () => {
  for (const [environment, blocks] of SETTINGS_BLOCKS) {
    const settings = findPage(loadPages(environment).pages, "settings");
    assert.deepEqual(
      staticComponents(settings).map(([key]) => key),
      blocks,
      JSON.stringify(environment),
    );
  }
});

const COMPONENT_PREFIX = "DmsAssistant";
const CUSTOM_COMPONENT = /"(DmsAssistant[A-Z][A-Za-z]+)"/g;
const COMPONENTS_DIR = path.resolve(
  __dirname,
  "../frontend-vue/app/components",
);
/**
 * What no DMS block draws: the Changes view, the Activity row drawer, the
 * connect block, the Guard rails card, and the Prompts page's hand-over to the
 * chat panel.
 */
const PAGE_CUSTOM_COMPONENTS = [
  "DmsAssistantActivityDetail",
  "DmsAssistantChangesView",
  "DmsAssistantConnectAssistant",
  "DmsAssistantGuardRails",
  "DmsAssistantPromptLauncher",
];

void test("names only the custom components the frontend registers, where no DMS block fits", async () => {
  const { pages } = loadPages();
  /** @type {Set<string>} */
  const names = new Set();
  for (const page of pages) {
    for (const [, component] of staticComponents(page)) {
      const serialized = JSON.stringify(await component.serialize());
      for (const match of serialized.matchAll(CUSTOM_COMPONENT)) {
        names.add(match[1]);
      }
    }
  }
  assert.deepEqual(
    [...names].sort((left, right) => left.localeCompare(right)),
    PAGE_CUSTOM_COMPONENTS,
  );
  for (const name of names) {
    const file = `${name.slice(COMPONENT_PREFIX.length)}.vue`;
    assert.ok(
      require("node:fs").existsSync(path.join(COMPONENTS_DIR, file)),
      `${name} is registered from ${file}`,
    );
  }
});

const PeriodSchema = z.looseObject({
  options: z.looseObject({
    id: z.unknown().optional(),
    rememberKey: z.unknown().optional(),
    rangeLabel: z.unknown().optional(),
    variant: z.unknown().optional(),
    presets: z.unknown().optional(),
    defaultPreset: z.unknown().optional(),
    comparisons: z.unknown().optional(),
    defaultComparison: z.unknown().optional(),
    comparisonControl: z.unknown().optional(),
  }),
});

const LogSchema = z.looseObject({
  options: z.looseObject({
    source: z.looseObject({ periodScope: z.unknown().optional() }),
  }),
});

/** @param {RegisteredPage} page - A registered page. */
async function toolbarPeriod(page) {
  const [firstKey, toolbar] = staticComponents(page)[0];
  const info = await toolbar.componentInfo;
  const children = info.children ?? [];
  const period = children.find((child) => child.id === "period");
  assert.ok(period, `${page.pageId} toolbar has a period`);
  return {
    firstKey,
    toolbar: await toolbar.serialize(),
    childIds: children.map((child) => child.id),
    period: PeriodSchema.parse(await period.component.serialize()),
  };
}

/**
 * @param {RegisteredPage[]} pages - The registered pages.
 * @param {string} id - Id of the page to find.
 */
function findPage(pages, id) {
  const page = pages.find((candidate) => candidate.pageId === id);
  assert.ok(page, `${id} is registered`);
  return page;
}

void test("opens the Activity page with the DMS page toolbar, its period only", async () => {
  const { pages } = loadPages();
  const { firstKey, toolbar, childIds, period } = await toolbarPeriod(
    findPage(pages, "activity"),
  );
  assert.equal(firstKey, "toolbar");
  assert.equal(toolbar.componentName, "dms-page-toolbar-block");
  assert.deepEqual(childIds, ["period"]);
  assert.equal(period.options.rememberKey, "ai");
  assert.equal(period.options.rangeLabel, "relative");
  assert.equal(period.options.variant, "segmented");
});

void test("scopes the audit log to the Activity period, the whole log by default", async () => {
  const { pages } = loadPages();
  const activity = findPage(pages, "activity");
  const { period } = await toolbarPeriod(activity);
  assert.equal(period.options.id, "ai-activity");
  assert.equal(period.options.defaultPreset, "all");
  assert.deepEqual(period.options.comparisons, ["none"]);
  const log = LogSchema.parse(
    await staticComponent(activity, "log").serialize(),
  );
  assert.equal(log.options.source.periodScope, "ai-activity");
});

const FilterItemsSchema = z.looseObject({
  options: z.looseObject({
    items: z.array(z.looseObject({ value: z.string(), label: z.string() })),
  }),
});

const LogColumnsSchema = z.looseObject({
  options: z.looseObject({
    columns: z.array(
      z.looseObject({
        id: z.string(),
        type: z.looseObject({
          filterComponents: z.looseObject({ default: z.unknown() }),
        }),
      }),
    ),
  }),
});

void test("offers each action once in the Activity Tool filter, whichever provider ran it, in English and French", async () => {
  const { pages } = loadPages();
  const log = LogColumnsSchema.parse(
    await staticComponent(findPage(pages, "activity"), "log").serialize(),
  );
  const column = log.options.columns.find(({ id }) => id === "tool");
  assert.ok(column, "the log has a Tool column");
  const { items } = FilterItemsSchema.parse(
    column.type.filterComponents.default,
  ).options;
  assert.ok(items.length > 0);
  for (const file of PAGE_LOCALES) {
    const locale = readLocale(file);
    const labels = items.map((item) => translate(locale, item.label));
    const repeated = labels.filter((label, at) => labels.indexOf(label) !== at);
    assert.deepEqual(repeated, [], file);
  }
});
