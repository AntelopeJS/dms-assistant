import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  rm,
  stat,
  truncate,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseTscOutput,
  resolveModuleRootForFile,
  runTypecheck,
} from "../../src/agent/typecheck.js";
import {
  TYPECHECK_CLEAN_MESSAGE,
  TYPECHECK_NO_TSCONFIG_MESSAGE,
  TYPECHECK_UNAVAILABLE_MESSAGE,
} from "../../src/constants/typecheck.js";

const BUILD_INFO = "node_modules/.cache/dms-assistant/typecheck.tsbuildinfo";
const REAL_TSC_TIMEOUT_MS = 60_000;

describe("parseTscOutput", () => {
  it("extracts error TS lines and counts them", () => {
    const out = [
      "src/a.ts(1,2): error TS2322: Type 'string' is not assignable to type 'X'.",
      "some unrelated line",
      "src/b.ts(3,4): error TS2345: Argument of type ...",
    ].join("\n");
    const { errorCount, summary } = parseTscOutput(out);
    expect(errorCount).toBe(2);
    expect(summary).toContain("error TS2322");
    expect(summary).toContain("error TS2345");
    expect(summary).not.toContain("unrelated");
  });

  it("returns zero when there are no diagnostic lines", () => {
    expect(parseTscOutput("all good\n").errorCount).toBe(0);
  });
});

describe("resolveModuleRootForFile", () => {
  const project = resolve("/proj");
  const dmsAssistant = join(project, "modules", "dms-assistant");
  const roots = [project, dmsAssistant];

  it("maps a file to the deepest containing root", () => {
    expect(
      resolveModuleRootForFile(join(dmsAssistant, "src", "x.ts"), roots),
    ).toBe(dmsAssistant);
  });

  it("maps a host file to the host root", () => {
    expect(resolveModuleRootForFile(join(project, "app", "y.ts"), roots)).toBe(
      project,
    );
  });

  it("returns null for a file outside every root", () => {
    expect(resolveModuleRootForFile("/elsewhere/z.ts", roots)).toBeNull();
  });
});

describe("runTypecheck", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "dms-assistant-tsc-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("no-ops when the target has no tsconfig", async () => {
    const result = await runTypecheck({
      targetRoot: dir,
      logger: { warn: () => {} },
    });
    expect(result.ran).toBe(false);
    expect(result.ok).toBe(true);
    expect(result.summary).toBe(TYPECHECK_NO_TSCONFIG_MESSAGE);
  });

  it("reports a clean run when tsc exits zero", async () => {
    await writeFile(join(dir, "tsconfig.json"), "{}");
    const exec = vi.fn(async () => ({ stdout: "", stderr: "" }));
    const result = await runTypecheck({ targetRoot: dir, exec });
    expect(result.ran).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.summary).toBe(TYPECHECK_CLEAN_MESSAGE);
  });

  it("reports type errors parsed from a non-zero tsc run", async () => {
    await writeFile(join(dir, "tsconfig.json"), "{}");
    const exec = vi.fn(async () => {
      throw {
        stdout: "src/a.ts(1,2): error TS2322: nope",
        stderr: "",
        code: 2,
      };
    });
    const result = await runTypecheck({ targetRoot: dir, exec });
    expect(result.ran).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.errorCount).toBe(1);
    expect(result.summary).toContain("error TS2322");
  });

  it("stays best-effort when tsc itself fails to run", async () => {
    await writeFile(join(dir, "tsconfig.json"), "{}");
    const exec = vi.fn(async () => {
      throw { stdout: "", stderr: "command not found: tsc", code: "ENOENT" };
    });
    const result = await runTypecheck({
      targetRoot: dir,
      exec,
      logger: { warn: () => {} },
    });
    expect(result.ran).toBe(false);
    expect(result.ok).toBe(true);
    expect(result.summary).toBe(TYPECHECK_UNAVAILABLE_MESSAGE);
  });

  it(
    "reads only the project's own errors when its build info cannot be written (fails a check that takes tsc's TS5033 for a type error, or for a compiler that could not run)",
    async () => {
      const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
      const check = () =>
        runTypecheck({
          targetRoot: dir,
          exec: (_command, [, , ...args], options) =>
            promisify(execFile)(process.execPath, [tsc, ...args], options),
        });
      await mkdir(join(dir, BUILD_INFO), { recursive: true });
      await writeFile(
        join(dir, "tsconfig.json"),
        '{"compilerOptions":{"types":[]}}',
      );
      await writeFile(join(dir, "price.ts"), "export const price = 1;");
      expect(await check()).toEqual({
        ran: true,
        ok: true,
        errorCount: 0,
        summary: TYPECHECK_CLEAN_MESSAGE,
      });
      await writeFile(join(dir, "price.ts"), "export const price: string = 1;");
      const broken = await check();
      expect(broken).toMatchObject({ ran: true, ok: false, errorCount: 1 });
      expect(broken.summary).toContain("price.ts(1,14): error TS2322");
    },
    REAL_TSC_TIMEOUT_MS,
  );

  it(
    "answers from the last check, the errors it left included, and from scratch when that was cut short (fails a check that forgets an old error, misses a file its change broke, or trusts a half-written build info)",
    async () => {
      const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
      const check = async () => {
        const { errorCount, summary } = await runTypecheck({
          targetRoot: dir,
          exec: (_command, [, , ...args], options) =>
            promisify(execFile)(process.execPath, [tsc, ...args], options),
        });
        return { errorCount, files: summary.match(/^\w+\.ts/gm) ?? [] };
      };
      const write = (file: string, source: string) =>
        writeFile(join(dir, file), source);
      const brokenOnly = { errorCount: 1, files: ["broken.ts"] };
      await write("tsconfig.json", '{"compilerOptions":{"types":[]}}');
      await write("price.ts", "export const price = 1;");
      await write(
        "total.ts",
        'import { price } from "./price"; export const total: number = price;',
      );
      await write("broken.ts", "export const name: string = 1;");
      expect(await check()).toEqual(brokenOnly);
      expect(await check()).toEqual(brokenOnly);
      await write("price.ts", 'export const price = "1";');
      expect(await check()).toEqual({
        errorCount: 2,
        files: ["broken.ts", "total.ts"],
      });
      await write("price.ts", "export const price = 1;");
      const { size } = await stat(join(dir, BUILD_INFO));
      await truncate(join(dir, BUILD_INFO), Math.floor(size / 2));
      expect(await check()).toEqual(brokenOnly);
    },
    REAL_TSC_TIMEOUT_MS,
  );
});
