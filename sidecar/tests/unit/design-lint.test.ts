import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runDesignLint } from "../../src/agent/design-lint.js";

function stylish(root: string): string {
  return [
    "",
    join(root, "frontend-vue", "components", "LoyaltyBanner.vue"),
    "  92:11  error  Use <UButton> instead of a raw <button>  dms/no-raw-control",
    "",
    join(root, "frontend-vue", "pages", "home.vue"),
    "  4:20  error  Use text-md (13 px)  dms/no-off-scale-text",
    "",
    "✖ 2 problems (2 errors, 0 warnings)",
    "",
  ].join("\n");
}

function failingExec(stdout: string, code: number | string = 1) {
  return vi.fn(async () => {
    throw Object.assign(new Error("Command failed"), {
      stdout,
      stderr: "",
      code,
    });
  });
}

describe("runDesignLint", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "design-lint-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function withScript(script: string | null): Promise<void> {
    const scripts = script === null ? {} : { "lint:design": script };
    await writeFile(join(dir, "package.json"), JSON.stringify({ scripts }));
  }

  it("skips a root whose package.json has no lint:design script, silently", async () => {
    await withScript(null);
    const exec = vi.fn();
    const logger = { warn: vi.fn() };
    const result = await runDesignLint({ targetRoot: dir, exec, logger });
    expect(result.ran).toBe(false);
    expect(exec).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("skips a root with no package.json, silently", async () => {
    const exec = vi.fn();
    const logger = { warn: vi.fn() };
    const result = await runDesignLint({ targetRoot: dir, exec, logger });
    expect(result.ran).toBe(false);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("runs the script in the root with the typecheck's bounds", async () => {
    await withScript("eslint frontend-vue");
    const exec = vi.fn(async () => ({ stdout: "", stderr: "" }));
    const result = await runDesignLint({ targetRoot: dir, exec });
    expect(result).toEqual({ ran: true, ok: true, summary: "" });
    expect(exec).toHaveBeenCalledWith(
      "pnpm",
      ["run", "--silent", "lint:design"],
      { cwd: dir, timeout: 60_000, maxBuffer: 8 * 1024 * 1024 },
    );
  });

  it("lists each finding on one line, with its file relative to the root", async () => {
    await withScript("eslint frontend-vue");
    const result = await runDesignLint({
      targetRoot: dir,
      exec: failingExec(stylish(dir)),
    });
    expect(result.ran).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.summary.split("\n")).toEqual([
      "frontend-vue/components/LoyaltyBanner.vue:92:11 error Use <UButton> instead of a raw <button> dms/no-raw-control",
      "frontend-vue/pages/home.vue:4:20 error Use text-md (13 px) dms/no-off-scale-text",
    ]);
  });

  it("caps the findings it lists and says how many it left out", async () => {
    await withScript("eslint frontend-vue");
    const file = join(dir, "frontend-vue", "a.vue");
    const findings = Array.from(
      { length: 35 },
      (_, i) => `  ${i + 1}:1  error  Raw control  dms/no-raw-control`,
    );
    const result = await runDesignLint({
      targetRoot: dir,
      exec: failingExec([file, ...findings].join("\n")),
    });
    const lines = result.summary.split("\n");
    expect(lines).toHaveLength(31);
    expect(lines.at(-1)).toBe("…and 5 more findings.");
  });

  it("skips with a warning when the script fails without a finding (missing plugin, crash, timeout)", async () => {
    await withScript("eslint frontend-vue");
    const logger = { warn: vi.fn() };
    const result = await runDesignLint({
      targetRoot: dir,
      exec: failingExec("Error [ERR_PACKAGE_PATH_NOT_EXPORTED]", 2),
      logger,
    });
    expect(result.ran).toBe(false);
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it("reads the findings of a real failing script through pnpm", async () => {
    await writeFile(join(dir, "report.txt"), stylish(dir));
    await writeFile(
      join(dir, "lint.mjs"),
      'import { readFileSync } from "node:fs"; process.stdout.write(readFileSync("report.txt", "utf8")); process.exit(1);',
    );
    await withScript("node lint.mjs");
    const result = await runDesignLint({ targetRoot: dir });
    expect(result.ok).toBe(false);
    expect(result.summary).toContain(
      "frontend-vue/components/LoyaltyBanner.vue:92:11 error Use <UButton> instead of a raw <button> dms/no-raw-control",
    );
  });
});
