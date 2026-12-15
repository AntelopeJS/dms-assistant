import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DMS_MCP_TOOL_NAME_PREFIX } from "../../src/constants/mcp.js";
import type { ScriptedCall } from "../helpers/claude-scripts.js";
import { useClaudeTurnRunner } from "../helpers/claude-turn-runner.js";

const TEST_TIMEOUT_MS = 30_000;
const DMS = DMS_MCP_TOOL_NAME_PREFIX;

const TRANSLATE_IN_TEMP = join(tmpdir(), "translate.js");
const DICT_IN_TEMP = join(tmpdir(), "dict.js");

const SVG_GENERATOR = [
  "require('fs').writeFileSync('mockups/fleet/assets/truck.svg',",
  `'<svg xmlns=\\"http://www.w3.org/2000/svg\\" viewBox=\\"0 0 24 24\\"><path d=\\"M3 7h11v8H3z\\"/></svg>')`,
].join("");

const READ_SPEC_COMMAND =
  "node -e \"const s=require('./mockups/fleet/spec.json');console.log(s.pages.map(p=>p.title).join(', '))\"";

const call = (
  id: string,
  name: string,
  input: ScriptedCall["input"],
): ScriptedCall => ({ id, name, input });

const mcp = (
  id: string,
  tool: string,
  input: ScriptedCall["input"] = {},
): ScriptedCall => call(id, `${DMS}${tool}`, input);

const bash = (id: string, command: string): ScriptedCall =>
  call(id, "Bash", { command });

const write = (id: string, file_path: string): ScriptedCall =>
  call(id, "Write", { file_path, content: "console.log('ok')\n" });

const MOCKUP_CALLS = (): ScriptedCall[] => [
  mcp("annotations", "mockup_annotations", { mockup: "fleet" }),
  mcp("patch-removes", "mockup_patch_spec", {
    mockup: "fleet",
    patch: [
      { op: "remove", path: "/pages/0/tree/3" },
      { op: "remove", path: "/pages/2" },
    ],
  }),
  mcp("design-get", "design_get"),
  mcp("design-update", "design_update", { colors: { primary: "#0f766e" } }),
  bash("read-spec-script", READ_SPEC_COMMAND),
];

const BEFORE: ScriptedCall[] = [
  ...MOCKUP_CALLS(),
  bash("svg-inline", `node -e "${SVG_GENERATOR}"`),
  write("write-translate", TRANSLATE_IN_TEMP),
  bash("run-translate", `node ${TRANSLATE_IN_TEMP}`),
  write("write-dict", DICT_IN_TEMP),
  bash("run-dict", `node ${DICT_IN_TEMP}`),
  mcp("catalog", "builder_catalog"),
];

const afterCalls = (projectDir: string): ScriptedCall[] => [
  ...MOCKUP_CALLS(),
  write("write-svg-script", join(".dms", "scratch", "truck-icon.js")),
  bash("svg-script", "node .dms/scratch/truck-icon.js"),
  write("write-translate", join(projectDir, ".dms", "scratch", "translate.js")),
  bash("run-translate", "node .dms/scratch/translate.js"),
  write("write-dict", join(".dms", "scratch", "dict.js")),
  bash("run-dict", "node .dms/scratch/dict.js"),
  mcp("catalog", "builder_catalog"),
];

describe("the mockup conversation that stopped on approvals", () => {
  const { runTurn, projectDir } = useClaudeTurnRunner();

  it(
    "asks only for the commands that name the system temp folder or SVG markup, and for nothing once the scripts work in the scratch folder (fails when the scratch folder counts as outside the project, or when a temp-folder script is left unasked)",
    async () => {
      const tempFilesBefore = [TRANSLATE_IN_TEMP, DICT_IN_TEMP].map((file) =>
        existsSync(file),
      );

      const before = await runTurn(BEFORE);
      expect(before.tools).toHaveLength(BEFORE.length);
      expect(before.prompts.map((p) => p.callId)).toEqual([
        "svg-inline",
        "run-translate",
        "run-dict",
      ]);

      const after = await runTurn(afterCalls(projectDir()));
      expect(after.prompts.map((p) => p.callId)).toEqual([]);
      const afterTools = after.tools.slice(before.tools.length);
      expect(afterTools).toHaveLength(afterCalls(projectDir()).length);
      expect(afterTools.every((tool) => tool.isAllowed)).toBe(true);

      expect(
        [TRANSLATE_IN_TEMP, DICT_IN_TEMP].map((file) => existsSync(file)),
      ).toEqual(tempFilesBefore);
    },
    TEST_TIMEOUT_MS,
  );
});
