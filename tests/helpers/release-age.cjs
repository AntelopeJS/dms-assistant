const fs = require("node:fs");
const path = require("node:path");
const { z } = require("zod");

const ROOT = path.resolve(__dirname, "../..");
const PNPM_WORKSPACES = [
  "pnpm-workspace.yaml",
  "sidecar/pnpm-workspace.yaml",
  "frontend-vue/pnpm-workspace.yaml",
];
/** @type {Record<string, number>} */
const MINUTES_PER_UNIT = { minute: 1, hour: 60, day: 1440, week: 10_080 };

const RuleSchema = z.looseObject({
  minimumReleaseAge: z.string().optional(),
  matchPackageNames: z.array(z.string()).optional(),
});
const RenovateSchema = RuleSchema.extend({
  packageRules: z.array(RuleSchema).optional(),
});

/**
 * @param {string} age - A Renovate duration such as `"1 day"` or `"24 hours"`.
 * @returns {number} The duration in minutes.
 */
function renovateMinutes(age) {
  const match = /^(\d+) (minute|hour|day|week)s?$/.exec(age);
  if (!match) throw new Error(`unsupported Renovate duration: ${age}`);
  return Number(match[1]) * MINUTES_PER_UNIT[match[2]];
}

/**
 * The release ages `renovate.json` sets, at its top level and per package rule.
 *
 * @returns {{ packages: string, minutes: number }[]} Each age in minutes, with the packages it covers.
 */
function renovateReleaseAges() {
  const renovate = RenovateSchema.parse(
    JSON.parse(fs.readFileSync(path.join(ROOT, "renovate.json"), "utf8")),
  );
  return [renovate, ...(renovate.packageRules ?? [])].flatMap((rule) =>
    rule.minimumReleaseAge === undefined
      ? []
      : [
          {
            packages: rule.matchPackageNames?.join(", ") ?? "every package",
            minutes: renovateMinutes(rule.minimumReleaseAge),
          },
        ],
  );
}

/**
 * The longest `minimumReleaseAge` of the repository's pnpm workspaces.
 *
 * @returns {number} The age in minutes below which pnpm refuses to resolve a release.
 */
function pnpmReleaseAge() {
  return Math.max(
    ...PNPM_WORKSPACES.map((file) => {
      const source = fs.readFileSync(path.join(ROOT, file), "utf8");
      const match = /^minimumReleaseAge: (\d+)$/m.exec(source);
      if (!match) throw new Error(`${file} sets no minimumReleaseAge`);
      return Number(match[1]);
    }),
  );
}

module.exports = { pnpmReleaseAge, renovateReleaseAges };
