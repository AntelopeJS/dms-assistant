import path from "node:path";
import { describe, expect, it } from "vitest";
import type { TypecheckResult } from "../../src/agent/typecheck.js";
import type { LogsClient } from "../../src/logs/logs-client.js";
import type { BufferedLog } from "../../src/logs/types.js";
import {
  inspectBuild,
  summarizeReloadErrors,
  uniqueEditedRoots,
} from "../../src/server/safety-net.js";

const PROJECT = path.resolve("/proj");
const DMS_ASSISTANT = path.join(PROJECT, "modules", "dms-assistant");
const KNOWN_ROOTS = [PROJECT, DMS_ASSISTANT];

function noLogs(): LogsClient {
  return { getLogs: async () => [] };
}

function withLogs(logs: BufferedLog[]): LogsClient {
  return { getLogs: async () => logs };
}

const clean: TypecheckResult = {
  ran: true,
  ok: true,
  errorCount: 0,
  summary: "No type errors.",
};
const broken: TypecheckResult = {
  ran: true,
  ok: false,
  errorCount: 1,
  summary: "Type errors found:\nsrc/a.ts(1,2): error TS2322: nope",
};

describe("uniqueEditedRoots", () => {
  it("dedupes edited files down to their owning roots", () => {
    const roots = uniqueEditedRoots(
      [
        path.join(DMS_ASSISTANT, "src", "a.ts"),
        path.join(DMS_ASSISTANT, "src", "b.ts"),
        path.join(PROJECT, "app", "c.ts"),
      ],
      KNOWN_ROOTS,
    );
    expect(roots.sort()).toEqual([PROJECT, DMS_ASSISTANT]);
  });
});

describe("summarizeReloadErrors", () => {
  it("keeps only reload-channel error entries", () => {
    const summary = summarizeReloadErrors([
      {
        time: 1,
        channel: "loader.hot-reload",
        levelId: 40,
        args: ["error TS2322"],
      },
      { time: 2, channel: "app", levelId: 40, args: ["unrelated"] },
      { time: 3, channel: "loader.hot-reload", levelId: 20, args: ["info"] },
    ]);
    expect(summary).toContain("error TS2322");
    expect(summary).not.toContain("unrelated");
    expect(summary).not.toContain("info");
  });

  it("returns null when nothing matches", () => {
    expect(summarizeReloadErrors([])).toBeNull();
  });
});

describe("inspectBuild", () => {
  const base = {
    editedFiles: [path.join(DMS_ASSISTANT, "src", "a.ts")],
    knownRoots: KNOWN_ROOTS,
    sinceMs: 0,
    delay: async () => {},
  };

  it("lets the host settle while it checks, and reads its logs once both are done (fails when the wait starts after the check, or when the logs are read before it ends)", async () => {
    const steps: string[] = [];
    await inspectBuild({
      ...base,
      delay: async () => {
        steps.push("wait starts");
        await new Promise((resolve) => setTimeout(resolve, 20));
        steps.push("wait ends");
      },
      runTypecheckFn: async () => {
        steps.push("checked");
        return clean;
      },
      logsClient: {
        getLogs: async () => {
          steps.push("logs read");
          return [];
        },
      },
    });
    expect(steps).toEqual(["wait starts", "checked", "wait ends", "logs read"]);
  });

  it("returns null when the build is healthy", async () => {
    const { healPrompt } = await inspectBuild({
      ...base,
      logsClient: noLogs(),
      runTypecheckFn: async () => clean,
    });
    expect(healPrompt).toBeNull();
  });

  it("returns a heal prompt when the typecheck fails", async () => {
    const { healPrompt } = await inspectBuild({
      ...base,
      logsClient: noLogs(),
      runTypecheckFn: async () => broken,
    });
    expect(healPrompt).not.toBeNull();
    expect(healPrompt).toContain("error TS2322");
  });

  it("tells the agent the typecheck target of each broken module", async () => {
    const { healPrompt } = await inspectBuild({
      ...base,
      logsClient: noLogs(),
      runTypecheckFn: async () => broken,
    });
    expect(healPrompt).toContain(JSON.stringify({ target: DMS_ASSISTANT }));
  });

  it("returns a heal prompt when the host log has reload errors", async () => {
    const { healPrompt } = await inspectBuild({
      ...base,
      logsClient: withLogs([
        {
          time: 5,
          channel: "loader.hot-reload",
          levelId: 40,
          args: ["reload failed"],
        },
      ]),
      runTypecheckFn: async () => clean,
    });
    expect(healPrompt).not.toBeNull();
    expect(healPrompt).toContain("reload failed");
  });
});

describe("the design lint in the safety net", () => {
  const base = {
    editedFiles: [path.join(PROJECT, "frontend-vue", "components", "A.vue")],
    knownRoots: KNOWN_ROOTS,
    sinceMs: 0,
    delay: async () => {},
    logsClient: noLogs(),
  };
  const finding =
    "frontend-vue/components/A.vue:3:5 error Use <UButton> instead of a raw <button> dms/no-raw-control";
  const linted = async () => finding;

  it("asks for a fix of the design findings when the build is healthy", async () => {
    const report = await inspectBuild({
      ...base,
      runTypecheckFn: async () => clean,
      runDesignLintFn: linted,
    });
    expect(report.healPrompt).toContain(finding);
    expect(report.healPrompt).not.toContain("broke the build");
    expect(report.errors).toContain(finding);
    expect(report.typecheck).toBe("passed");
  });

  it("puts the design findings beside the type errors", async () => {
    const report = await inspectBuild({
      ...base,
      runTypecheckFn: async () => broken,
      runDesignLintFn: linted,
    });
    expect(report.healPrompt).toContain("error TS2322");
    expect(report.healPrompt).toContain(finding);
  });

  it("lints each edited root once", async () => {
    const linting: string[] = [];
    await inspectBuild({
      ...base,
      editedFiles: [
        path.join(PROJECT, "frontend-vue", "a.vue"),
        path.join(PROJECT, "frontend-vue", "b.vue"),
        path.join(DMS_ASSISTANT, "src", "c.ts"),
      ],
      runTypecheckFn: async () => clean,
      runDesignLintFn: async (root) => {
        linting.push(root);
        return null;
      },
    });
    expect(linting.sort()).toEqual([PROJECT, DMS_ASSISTANT]);
  });

  it("asks for nothing when no edited root has a design lint", async () => {
    const report = await inspectBuild({
      ...base,
      runTypecheckFn: async () => clean,
      runDesignLintFn: async () => null,
    });
    expect(report.healPrompt).toBeNull();
  });
});
