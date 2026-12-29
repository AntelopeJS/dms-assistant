import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXIT = { changed: 1, tool: 2 };

/**
 * Runs one formal Vitest spec in `sidecar/`. Prints nothing when it passes;
 * exits 1 when a rule changed and 2 when pnpm or Vitest could not run.
 *
 * @param {string} spec - Spec path relative to `sidecar/`.
 */
export function runFormalSpec(spec) {
  const run = spawnSync(
    `pnpm --dir sidecar exec vitest run ${spec} --maxWorkers=1 --reporter=dot`,
    {
      shell: true,
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 268_435_456,
    },
  );
  if (run.error) {
    console.error(`check: cannot run pnpm: ${run.error.message}`);
    process.exit(EXIT.tool);
  }
  if (run.status !== 0) {
    process.stderr.write(`${run.stdout}${run.stderr}`);
    process.exit(
      /FAIL|AssertionError|expected/.test(run.stdout + run.stderr)
        ? EXIT.changed
        : EXIT.tool,
    );
  }
}
