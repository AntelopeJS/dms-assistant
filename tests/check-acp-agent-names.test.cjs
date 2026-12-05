const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const SCRIPT = path.resolve(__dirname, "../scripts/check-acp-agent-names.mjs");
const TABLE = "sidecar/src/constants/acp-agents.ts";
const MADE_UP_TABLE = `export const ACP_AGENT_NAMES = ["zeta", "omega"] as const;\n`;

/** @type {string[]} */
const roots = [];

after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/**
 * A repository of the files given, by path.
 * @param {Record<string, string>} files
 * @returns {string}
 */
function repository(files) {
  const root = mkdtempSync(path.join(tmpdir(), "acp-names-"));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  return root;
}

/** @param {string} root */
function check(root) {
  const run = spawnSync(process.execPath, [SCRIPT, root], {
    encoding: "utf8",
  });
  return { status: run.status, output: run.stderr };
}

void test("passes while the dashboard and the module name no agent of the table", () => {
  const root = repository({
    [TABLE]: MADE_UP_TABLE,
    "frontend-vue/app/a.vue": `<script setup lang="ts">const agents = statuses;</script>`,
    "frontend-vue/i18n/panel.json": `{ "agent": "Claude Code" }`,
    "src/b.ts": `export const AGENT = "claude";`,
  });
  assert.deepEqual(check(root), { status: 0, output: "" });
});

void test("fails on each folder an agent's name appears in, naming the file, the line and the agent, in any case (fails a rule that scans one folder or matches one case)", () => {
  const root = repository({
    [TABLE]: MADE_UP_TABLE,
    "frontend-vue/app/chat/a.ts": `const fine = 1;\nconst picked = "zeta";\n`,
    "frontend-vue/app/views/b.vue": `<template><p>Omega CLI</p></template>`,
    "frontend-vue/i18n/locales/x.json": `{ "label": "ZETA agent" }`,
    "src/c.ts": `export const omegaCli = true;`,
  });
  const { status, output } = check(root);
  assert.equal(status, 1);
  for (const expected of [
    `frontend-vue/app/chat/a.ts:2: "zeta"`,
    `frontend-vue/app/views/b.vue:1: "omega"`,
    `frontend-vue/i18n/locales/x.json:1: "zeta"`,
    `src/c.ts:1: "omega"`,
  ]) {
    assert.ok(output.includes(expected), `${expected}\n${output}`);
  }
});

void test("reads the names from the table, so a new agent is caught without a change to the rule (fails a rule with the names written in it)", () => {
  const root = repository({
    [TABLE]: `export const ACP_AGENT_NAMES = ["zeta", "omega", "kappa"] as const;\n`,
    "src/a.ts": `export const KAPPA = "kappa";`,
  });
  const { status, output } = check(root);
  assert.equal(status, 1);
  assert.ok(output.includes(`src/a.ts:1: "kappa"`), output);
});

void test("scans the sidecar's sources but not the table itself, so the table is the one place that names an agent (fails a rule that skips the sidecar or flags the table)", () => {
  const root = repository({
    [TABLE]: MADE_UP_TABLE,
    "sidecar/src/providers/acp.ts": `export const zeta = "zeta";`,
  });
  const { status, output } = check(root);
  assert.equal(status, 1);
  assert.ok(output.includes(`sidecar/src/providers/acp.ts:1: "zeta"`), output);
  assert.ok(!output.includes(`${TABLE}:`), output);
});

void test("does not scan the tests, where the table's tests name the agents", () => {
  const root = repository({
    [TABLE]: MADE_UP_TABLE,
    "frontend-vue/tests/a.test.ts": `const agent = "omega";`,
    "tests/b.test.cjs": `const agent = "zeta";`,
    "sidecar/tests/c.test.ts": `const agent = "zeta";`,
  });
  assert.deepEqual(check(root), { status: 0, output: "" });
});

void test("flags a name that ends a word or starts a camel-case one, not a longer lowercase word (fails a substring match, which flags openCodex for an agent named opencode)", () => {
  const root = repository({
    [TABLE]: MADE_UP_TABLE,
    "src/a.ts": `export const zetabyte = 1;\nexport const zetaCli = 2;\nexport const ZETA_HOME = 3;\n`,
  });
  const { status, output } = check(root);
  assert.equal(status, 1);
  assert.ok(!output.includes(`src/a.ts:1:`), output);
  assert.ok(output.includes(`src/a.ts:2: "zeta"`), output);
  assert.ok(output.includes(`src/a.ts:3: "zeta"`), output);
});

void test("reports a clear error naming the table while it does not exist yet", () => {
  const root = repository({ "src/a.ts": `export const a = 1;` });
  const { status, output } = check(root);
  assert.equal(status, 1);
  assert.ok(output.includes(`${TABLE} does not exist`), output);
});

void test("reports a clear error when the table's names are not an array literal it can read", () => {
  const root = repository({
    [TABLE]: `export const ACP_AGENT_NAMES = names();\n`,
  });
  const { status, output } = check(root);
  assert.equal(status, 1);
  assert.ok(output.includes("ACP_AGENT_NAMES"), output);
});
