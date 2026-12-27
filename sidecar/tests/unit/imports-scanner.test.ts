import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scanImports } from "../../src/pages/imports-scanner.js";

const TMP_PREFIX = "dms-assistant-scanner-";

interface Harness {
  dir: string;
}

async function makeHarness(): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), TMP_PREFIX));
  return { dir };
}

async function writeNested(
  root: string,
  relativePath: string,
  content: string,
): Promise<string> {
  const full = join(root, relativePath);
  await mkdir(join(full, ".."), { recursive: true });
  await writeFile(full, content);
  return full;
}

async function buildSampleProject(root: string): Promise<{
  button: string;
  pageA: string;
  pageB: string;
  pageC: string;
}> {
  const button = await writeNested(
    root,
    "components/Button.vue",
    "<template><button/></template>",
  );
  const pageA = await writeNested(
    root,
    "pages/PageA.vue",
    `<script setup>\nimport Button from "../components/Button.vue";\n</script>`,
  );
  const pageB = await writeNested(
    root,
    "pages/PageB.vue",
    `<script setup>\nimport Button from "../components/Button.vue";\n</script>`,
  );
  const pageC = await writeNested(
    root,
    "pages/PageC.vue",
    `<script setup>\nimport Button from "../components/Button.vue";\n</script>`,
  );
  return { button, pageA, pageB, pageC };
}

describe("scanImports", () => {
  let harness: Harness;

  beforeEach(async () => {
    harness = await makeHarness();
  });

  afterEach(async () => {
    await rm(harness.dir, { recursive: true, force: true });
  });

  it("builds a reverse importers map for shared components", async () => {
    const { button, pageA, pageB, pageC } = await buildSampleProject(
      harness.dir,
    );
    const result = await scanImports(harness.dir);
    const importers = result.importersByFile.get(button) ?? [];
    expect(importers).toHaveLength(3);
    expect(importers).toEqual(expect.arrayContaining([pageA, pageB, pageC]));
  });

  it("ignores files inside node_modules and dist", async () => {
    await buildSampleProject(harness.dir);
    await writeNested(
      harness.dir,
      "node_modules/somepkg/index.js",
      `import "../../components/Button.vue";`,
    );
    await writeNested(
      harness.dir,
      "dist/page-bundle.js",
      `import "../components/Button.vue";`,
    );
    const result = await scanImports(harness.dir);
    const button = join(harness.dir, "components/Button.vue");
    const importers = result.importersByFile.get(button) ?? [];
    expect(importers).toHaveLength(3);
  });

  it("resolves directory imports via index files", async () => {
    const target = await writeNested(
      harness.dir,
      "lib/utils/index.ts",
      "export const x = 1;",
    );
    const importer = await writeNested(
      harness.dir,
      "pages/Home.vue",
      `<script setup>\nimport { x } from "../lib/utils";\n</script>`,
    );
    const result = await scanImports(harness.dir);
    const importers = result.importersByFile.get(target) ?? [];
    expect(importers).toContain(importer);
  });

  it("resolves an import to a file the walk does not list as one (fails a scan that trusts its own listing for a link, a file outside the project or one in an ignored folder)", async () => {
    const project = join(harness.dir, "project");
    const shared = await writeNested(harness.dir, "shared/format.ts", "");
    const built = await writeNested(project, "dist/client.js", "");
    await writeNested(project, "lib/real.ts", "");
    const link = join(project, "lib/linked.ts");
    await symlink(join(project, "lib/real.ts"), link, "file");
    const broken = join(project, "lib/broken.ts");
    await symlink(join(project, "lib/gone.ts"), broken, "file");
    const page = await writeNested(
      project,
      "pages/Home.ts",
      [
        'import { a } from "../../shared/format";',
        'import { b } from "../dist/client.js";',
        'import { c } from "../lib/linked";',
        'import { d } from "../lib/broken";',
      ].join("\n"),
    );
    const { importersByFile } = await scanImports(project);
    expect([...importersByFile]).toEqual(
      [shared, built, link].map((file) => [file, [page]]),
    );
  });

  it.each([
    ["a barrel", 'export * from "../lib/money";'],
    ["a named re-export", 'export { format } from "../lib/money";'],
    [
      "a TypeScript file named .js",
      'import { format } from "../lib/money.js";',
    ],
    ["a dynamic import", 'const load = () => import("../lib/money");'],
    ["a bare import", 'import "../lib/money";'],
  ])(
    "finds the importer behind %s (fails a scan of `import … from` alone)",
    async (_name, source) => {
      const target = await writeNested(harness.dir, "lib/money.ts", "");
      const importer = await writeNested(harness.dir, "pages/a.ts", source);
      const { importersByFile } = await scanImports(harness.dir);
      expect([...importersByFile]).toEqual([[target, [importer]]]);
    },
  );
});
