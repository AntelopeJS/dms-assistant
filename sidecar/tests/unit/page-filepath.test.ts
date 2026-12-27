import path from "node:path";
import { describe, expect, it } from "vitest";
import { createPageFilepathResolver } from "../../src/pages/page-filepath.js";
import type { RegistryClient } from "../../src/pages/registry-client.js";
import type { PagesRegistryEntry } from "../../src/pages/types.js";

const PROJECT_ROOT = path.resolve("/project");

const ENTRIES: PagesRegistryEntry[] = [
  {
    id: "orders",
    path: "/modules/shop/orders",
    filepath: "src/pages/orders.ts",
    moduleId: "shop",
  },
  { id: "home", path: "/", moduleId: "app" },
  {
    id: "order",
    path: "/modules/shop/orders/:id",
    filepath: "src/pages/order.ts",
    moduleId: "shop",
  },
  {
    id: "new-order",
    path: "/modules/shop/orders/new",
    filepath: "src/pages/new-order.ts",
    moduleId: "shop",
  },
];

function registryOf(read: () => Promise<PagesRegistryEntry[]>): RegistryClient {
  return {
    getRegistry: read,
    getStaleSinceMs: () => null,
    invalidate: () => {},
  };
}

describe("createPageFilepathResolver", () => {
  const resolve = createPageFilepathResolver(
    registryOf(async () => ENTRIES),
    PROJECT_ROOT,
  );

  it("maps a route to its page file, anchored at the project root", async () => {
    expect(await resolve("/modules/shop/orders/")).toBe(
      path.join(PROJECT_ROOT, "src", "pages", "orders.ts"),
    );
  });

  it("maps a detail route to its page file, and a fixed route before it (fails a route compared as text, or the first page that matches)", async () => {
    expect(await resolve("/modules/shop/orders/42")).toBe(
      path.join(PROJECT_ROOT, "src", "pages", "order.ts"),
    );
    expect(await resolve("/modules/shop/orders/new")).toBe(
      path.join(PROJECT_ROOT, "src", "pages", "new-order.ts"),
    );
  });

  it("finds a page registered since the registry was cached (fails a miss answered from the cache)", async () => {
    let entries: PagesRegistryEntry[] = [];
    const cached = createPageFilepathResolver(
      {
        getRegistry: async () => entries,
        getStaleSinceMs: () => null,
        invalidate: () => {
          entries = ENTRIES;
        },
      },
      PROJECT_ROOT,
    );
    expect(await cached("/modules/shop/orders")).toBe(
      path.join(PROJECT_ROOT, "src", "pages", "orders.ts"),
    );
  });

  it("resolves nothing for an unregistered route or a page without a file", async () => {
    expect(await resolve("/nowhere")).toBeUndefined();
    expect(await resolve("/")).toBeUndefined();
  });

  it("resolves nothing when the registry cannot be reached", async () => {
    const unreachable = createPageFilepathResolver(
      registryOf(async () => {
        throw new Error("backend down");
      }),
      PROJECT_ROOT,
    );
    expect(await unreachable("/modules/shop/orders")).toBeUndefined();
  });
});
