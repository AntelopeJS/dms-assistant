import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SIDECAR_BUILD = "pnpm build:sidecar";

const requirements = [
  {
    file: "playground/antelope.config.ts",
    pattern:
      /installCommand: \["pnpm install", "pnpm build", "pnpm build:sidecar"\]/,
  },
];

const buildFailures = requirements
  .filter(
    ({ file, pattern }) =>
      !pattern.test(readFileSync(join(root, file), "utf8")),
  )
  .map(
    ({ file }) =>
      `${file}: the playground must build the sidecar before startup (\`${SIDECAR_BUILD}\`).`,
  );

const DATABASE_DRIVERS = [
  "@antelopejs/mongodb",
  "@antelopejs/mysql",
  "@antelopejs/postgres",
  "@antelopejs/rethinkdb",
];

const ManifestSchema = z.object({
  dependencies: z.record(z.string(), z.string()).default({}),
});

const playgroundDependencies = ManifestSchema.parse(
  JSON.parse(readFileSync(join(root, "playground/package.json"), "utf8")),
).dependencies;

const clientFailures = DATABASE_DRIVERS.filter(
  (driver) => !Object.hasOwn(playgroundDependencies, driver),
).map(
  (driver) =>
    `playground/package.json: @antelopejs/dms runs the probe of ${driver} from the project to check a database; declare it in dependencies.`,
);

const configFailures = spawnSync(
  "git",
  ["ls-files", "--", "*antelope.config.ts"],
  { cwd: root, encoding: "utf8" },
)
  .stdout.split("\n")
  .filter((file) => file !== "" && !file.startsWith("e2e/"))
  .filter((file) => /-next\.\d/.test(readFileSync(join(root, file), "utf8")))
  .map(
    (file) =>
      `${file}: a preview (-next.) version breaks \`ajs project build\`; use a stable range.`,
  );

const failures = [...buildFailures, ...clientFailures, ...configFailures];

if (failures.length > 0) {
  process.stderr.write(`${failures.join("\n")}\n`);
  process.exitCode = 1;
}
