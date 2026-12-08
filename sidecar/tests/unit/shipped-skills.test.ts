import { describe, expect, it } from "vitest";
import {
  BUILDER_TOOL_NAMES,
  MOCKUP_TOOL_NAMES,
} from "../../src/constants/builder.js";
import { shippedSkillTexts } from "../helpers/shipped-skills.js";

const DMS_TOOL_NAME = /\b(?:builder|design|mockup)_[a-z_]+\b/g;
const BUILDER_ERROR_CODES: ReadonlySet<string> = new Set([
  "builder_unavailable",
]);

function toolNamesTheSkillsWrite(): string[] {
  const names = shippedSkillTexts().flatMap(
    (text) => text.match(DMS_TOOL_NAME) ?? [],
  );
  return [...new Set(names)]
    .filter((name) => !BUILDER_ERROR_CODES.has(name))
    .sort();
}

describe("the DMS workflow skills the module installs", () => {
  it("name exactly the builder, design and mockup tools the chat classifies (fails on skills that still teach builder_set_theme, or a table without design_get)", () => {
    expect(toolNamesTheSkillsWrite()).toEqual(
      [...BUILDER_TOOL_NAMES, ...MOCKUP_TOOL_NAMES].sort(),
    );
  });

  it("list a tone used in place of a named colour with the data palette (fails on skills without the compose-then-list rule, where the chat leaves the tier colours off its list of what is missing)", () => {
    expect(shippedSkillTexts().join("\n")).toMatch(
      /tone you chose in place of a colour the request names[^\n]*--dms-data-1/,
    );
  });
});
