import { describe, expect, it } from "vitest";
import {
  commandRulePrefix,
  detectDependencyChange,
  isCommandCovered,
} from "../../src/agent/command-analysis.js";

describe("dependency detection", () => {
  it.each([
    ["pnpm add jsvat", "adds_dependency", "pnpm-lock.yaml"],
    ["npm install left-pad", "adds_dependency", "package-lock.json"],
    ["yarn remove lodash", "removes_dependency", "yarn.lock"],
    [
      "cd app && pnpm --filter web add -D vitest",
      "adds_dependency",
      "pnpm-lock.yaml",
    ],
    ["bun rm zod", "removes_dependency", "bun.lock"],
    ["pnpm test & pnpm add zod", "adds_dependency", "pnpm-lock.yaml"],
    ["pnpm test |& npm i zod", "adds_dependency", "package-lock.json"],
    ["pnpm test 2>&1 & pnpm add zod", "adds_dependency", "pnpm-lock.yaml"],
    ["(cd app; pnpm add zod)", "adds_dependency", "pnpm-lock.yaml"],
    ["(pnpm add zod)", "adds_dependency", "pnpm-lock.yaml"],
    ['echo "$(pnpm add zod)"', "adds_dependency", "pnpm-lock.yaml"],
    ["echo `pnpm rm zod`", "removes_dependency", "pnpm-lock.yaml"],
    ["{ pnpm add zod; }", "adds_dependency", "pnpm-lock.yaml"],
    ["if true; then pnpm add zod; fi", "adds_dependency", "pnpm-lock.yaml"],
    ["/usr/bin/zsh -lc 'pnpm add zod'", "adds_dependency", "pnpm-lock.yaml"],
  ])("%s", (command, effect, lockfile) => {
    expect(detectDependencyChange(command)).toEqual({
      effect,
      touches: ["package.json", lockfile],
    });
  });

  it.each([
    "pnpm install",
    "npm i",
    "pnpm test",
    "git add .",
    "pnpm test 2>&1",
    "pnpm test &> out.log",
    'echo "a & pnpm add zod"',
    "echo a \\& pnpm add zod",
  ])("%s changes no dependency", (command) => {
    expect(detectDependencyChange(command)).toBeNull();
  });
});

describe("command rules", () => {
  it("keeps the first two words of a simple command", () => {
    expect(commandRulePrefix("pnpm test --run")).toBe("pnpm test");
    expect(commandRulePrefix("ls")).toBe("ls");
  });

  it("offers no rule for a compound or redirected command", () => {
    expect(commandRulePrefix("pnpm test && rm -rf x")).toBeNull();
    expect(commandRulePrefix("echo $(whoami)")).toBeNull();
  });

  it("covers a command only when every segment matches", () => {
    expect(isCommandCovered("pnpm test unit", ["pnpm test"])).toBe(true);
    expect(isCommandCovered("pnpm testing", ["pnpm test"])).toBe(false);
    expect(isCommandCovered("pnpm test; ls -la", ["pnpm test", "ls -la"])).toBe(
      true,
    );
    expect(isCommandCovered("pnpm test; rm -rf /", ["pnpm test"])).toBe(false);
    expect(isCommandCovered("pnpm test > out", ["pnpm test"])).toBe(false);
  });

  it.each([
    "pnpm test & other",
    "pnpm test& other",
    "pnpm test |& other",
    "pnpm test 2>&1",
    "pnpm test 2>&1 & other",
    "pnpm test &> out",
    "pnpm test () (other)\npnpm test",
    "pnpm test =(other)",
    "pnpm test ${ other }",
    "pnpm test \\' & other \\'",
    "pnpm test $$'\\' & other ''",
    "pnpm test $'a\\'' & other '",
    "pnpm test # '\npnpm test & other '",
    `pnpm test "\${x#'"'}" & other '"'`,
    "pnpm test 'a' & other 'b'",
  ])(
    "asks for what a rule on its first command does not name: %j",
    (command) => {
      expect(isCommandCovered(command, ["pnpm test"])).toBe(false);
      expect(commandRulePrefix(command)).toBeNull();
    },
  );

  it.each([
    "pnpm test &",
    "pnpm test & pnpm test unit",
    'pnpm test -t "a & b (c)"',
    "pnpm test -t 'a & b (c)'",
    "pnpm test a\\&b",
    "pnpm test 'end$' '(a & b)'",
  ])("covers a command whose every part the rule names: %j", (command) => {
    expect(isCommandCovered(command, ["pnpm test"])).toBe(true);
  });

  it("reads the script a system shell is started on", () => {
    const shell = "/usr/bin/zsh -lc";
    expect(commandRulePrefix(`${shell} 'pnpm test --run'`)).toBe("pnpm test");
    expect(isCommandCovered(`${shell} "pnpm test"`, ["pnpm test"])).toBe(true);
    expect(
      isCommandCovered(`${shell} 'pnpm test & other'`, ["pnpm test"]),
    ).toBe(false);
    expect(isCommandCovered(`${shell} 'other'`, ["pnpm test"])).toBe(false);
    expect(isCommandCovered("./bash -c 'pnpm test'", ["pnpm test"])).toBe(
      false,
    );
  });

  it.each([
    'bash -c "$SCRIPT"',
    "./bash -c 'pnpm test'",
    "/usr/bin/fish -lc 'pnpm test'",
    "powershell.exe -NoProfile -Command 'pnpm test'",
    `"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command 'pnpm test'`,
  ])("offers no rule on a shell whose script it cannot read: %s", (command) => {
    expect(commandRulePrefix(command)).toBeNull();
  });

  it.each([
    "bash -o pipefail -c 'pnpm test'",
    "bash -x script.sh",
    "CI=1 bash -c 'pnpm test'",
    "env CI=1 pnpm test",
    "timeout 60 pnpm test",
    "write_stdin --session-id 7 ls",
    "time pnpm test",
    "npm -w web test",
    "pnpm --filter web test",
    "yarn workspace web test",
    "CI=1",
  ])(
    "offers no rule when the first words do not say what runs: %s (fails a rule on any first two words)",
    (command) => {
      expect(commandRulePrefix(command)).toBeNull();
    },
  );

  it("keeps the variables a command sets ahead of its first two words", () => {
    const prefix = commandRulePrefix("CI=1 pnpm test --run");
    expect(prefix).toBe("CI=1 pnpm test");
    expect(isCommandCovered("CI=1 pnpm add zod", ["CI=1 pnpm test"])).toBe(
      false,
    );
  });

  it("offers a rule on a script file a shell runs", () => {
    expect(commandRulePrefix("bash scripts/build.sh")).toBe(
      "bash scripts/build.sh",
    );
  });
});
