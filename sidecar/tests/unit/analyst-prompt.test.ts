import { describe, expect, it } from "vitest";
import {
  ANALYST_DESCRIBE_PAGE_TOOL_NAME,
  ANALYST_LIST_PAGES_TOOL_NAME,
} from "../../src/constants/analyst.js";
import { HOST_CONTEXT_OPEN } from "../../src/constants/agent.js";
import { ANALYST_SYSTEM_PROMPT } from "../../src/prompts/analyst.js";

const lines = ANALYST_SYSTEM_PROMPT.split("\n");
const hostContextRule = lines.find((line) => line.includes(HOST_CONTEXT_OPEN));

describe("Analyst prompt, attached page rule", () => {
  it("names the host-context block and the tool that takes its path", () => {
    expect(hostContextRule).toContain(ANALYST_DESCRIBE_PAGE_TOOL_NAME);
  });

  it("describes an unlisted page by its path and says so when that fails (fails when a route-parameter page is dropped for not being listed)", () => {
    expect(hostContextRule).toContain(ANALYST_LIST_PAGES_TOOL_NAME);
    expect(hostContextRule).toContain("route parameter");
    expect(hostContextRule).toContain("cannot reach this page's data");
  });

  it("asks which page when no block names one", () => {
    expect(hostContextRule).toContain("ask which page they mean");
  });
});
