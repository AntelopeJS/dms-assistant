import { describe, expect, it } from "vitest";
import {
  ANALYST_COMPUTE_TOOL_NAME,
  ANALYST_DESCRIBE_PAGE_TOOL_NAME,
  ANALYST_LIST_PAGES_TOOL_NAME,
  ANALYST_READ_ROWS_TOOL_NAME,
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

describe("Analyst prompt, strict workspace rule", () => {
  const readRowsRules = lines.filter((line) =>
    line.includes(ANALYST_READ_ROWS_TOOL_NAME),
  );
  const strictRule = readRowsRules.find((line) => line.includes("strict"));

  it("scopes the row-reading rule to when the tool is among Analyst's tools (fails a prompt that tells a strict Analyst to call a tool it does not have)", () => {
    const readRule = readRowsRules.find((line) => line.includes("read rows"));
    expect(readRule).toContain("is among your tools");
  });

  it("tells a strict Analyst that the computation's value goes to the chat, never to state it, and what to say when it was not shown (fails a prompt that leaves it to guess or recompute)", () => {
    expect(strictRule).toContain("is not among your tools");
    expect(strictRule).toContain(ANALYST_COMPUTE_TOOL_NAME);
    expect(strictRule).toContain("straight to the user's chat");
    expect(strictRule).toContain("Never state, guess or recompute");
    expect(strictRule).toContain("return them from a script");
    expect(strictRule).toContain("`delivery` is `none`");
  });
});
