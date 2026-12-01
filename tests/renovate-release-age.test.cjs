const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  pnpmReleaseAge,
  renovateReleaseAges,
} = require("./helpers/release-age.cjs");

void test("no Renovate rule proposes a release pnpm is still too young to install", () => {
  const floor = pnpmReleaseAge();
  for (const { packages, minutes } of renovateReleaseAges()) {
    assert.ok(
      minutes >= floor,
      `${packages}: Renovate waits ${minutes} minutes but pnpm ${floor}, so its pull request carries no lockfile`,
    );
  }
});
