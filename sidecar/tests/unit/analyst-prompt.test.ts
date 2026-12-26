import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  computeResult,
  describedTable,
  loadResult,
  loadRows,
} from "../../../node_modules/@antelopejs/dms/dist/mcp/data/answers.js";
import { createDatasetRegistry } from "../../../node_modules/@antelopejs/dms/dist/mcp/data/datasets.js";
import {
  ANALYST_COMPUTE_TOOL_NAME,
  ANALYST_DESCRIBE_PAGE_TOOL_NAME,
  ANALYST_LIST_PAGES_TOOL_NAME,
  ANALYST_READ_ROWS_TOOL_NAME,
} from "../../src/constants/analyst.js";
import { HOST_CONTEXT_OPEN } from "../../src/constants/agent.js";
import { ANALYST_SYSTEM_PROMPT } from "../../src/prompts/analyst.js";

const AnswerSchema = z.record(z.string(), z.unknown());

function answered(result: { content: Array<{ text?: string }> }) {
  return AnswerSchema.parse(JSON.parse(result.content[0]?.text ?? ""));
}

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

describe("Analyst prompt, fields of the DMS answers", () => {
  const namedFields = (text: string) =>
    [...text.matchAll(/`([A-Za-z]+)`/g)].map((match) => match[1]);

  async function sentAnswers() {
    const column = {
      field: "name",
      header: "Name",
      type: "string",
      sortable: true,
      filterModes: [],
    };
    const table = {
      id: "orders",
      location: "/api/orders",
      searchable: true,
      columns: [column],
    };
    const loaded = await loadRows(
      {
        excludedFields: async () => new Map(),
        get: async (_url, schema) =>
          schema.parse({ results: [{ _id: "1", name: "a" }], total: 2 }),
      },
      createDatasetRegistry().of("analyst"),
      table,
      { name: "orders", page: "/orders", table: "orders" },
      false,
    );
    const computed = { ok: true as const, value: 1 };
    const strict = [
      answered(loadResult(true, "user", loaded)),
      answered(computeResult(true, "user", computed, [], [])),
    ];
    const plain = [
      AnswerSchema.parse(loaded),
      AnswerSchema.parse(describedTable(table)),
      answered(computeResult(false, "user", computed, [], [])),
    ];
    const columns = z.array(AnswerSchema).parse(plain[0]?.["columns"]);
    return { strict, all: [...strict, ...plain, ...columns] };
  }

  it("names in the strict rule only fields a strict DMS answers (fails a prompt that promises a strict Analyst `structure` or a load's `total`)", async () => {
    const sent = (await sentAnswers()).strict;
    const strictRule = lines.find((line) => line.includes("is strict")) ?? "";
    const named = namedFields(strictRule).filter((name) => name !== "none");
    expect(named.length).toBeGreaterThan(0);
    for (const answer of sent) {
      expect(Object.keys(answer)).toEqual(expect.arrayContaining(named));
    }
  });

  it("names nowhere a field no DMS answer holds (fails a prompt that renames or invents a field)", async () => {
    const sent = (await sentAnswers()).all.flatMap((answer) =>
      Object.keys(answer),
    );
    const unsent = namedFields(ANALYST_SYSTEM_PROMPT).filter(
      (name) => name !== "none" && !sent.includes(name ?? ""),
    );
    expect(unsent).toEqual([]);
  });
});
