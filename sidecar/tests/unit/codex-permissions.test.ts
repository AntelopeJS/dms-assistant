import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PermissionOutcome } from "../../src/agent/permission-bus.js";
import type { ToolDecision } from "../../src/agent/provider.js";
import { setBuilderAvailable } from "../../src/builder/capability.js";
import {
  CODEX_COMMAND_APPROVAL_METHOD,
  CODEX_FILE_CHANGE_APPROVAL_METHOD,
} from "../../src/constants/codex.js";
import { SAFE_MODE_DENIED_MESSAGE } from "../../src/constants/settings.js";
import { buildDeveloperInstructions } from "../../src/providers/codex/config.js";
import { createCodexPermissionHandler } from "../../src/providers/codex/permissions.js";
import type { TurnSettings } from "../../src/state/settings-types.js";
import { createTestBus } from "../helpers/permission-bus.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";

beforeAll(() => setBuilderAvailable(true));
afterAll(() => setBuilderAvailable(false));

const CONVERSATION = "conv-perm";
const ITEM_ID = "call_1";
const PROJECT_ROOT = "/srv/app";
const CHANGED_PATH = "/srv/app/src/page.ts";
const COMMAND = "rm -rf build";
const UNKNOWN_METHOD = "item/unknown/requestApproval";

function settings(overrides: Partial<TurnSettings>): TurnSettings {
  return { ...TURN_SETTINGS, generationMode: "vibe", ...overrides };
}

const APPROVED: PermissionOutcome = { isAllowed: true, allowedBy: "approved" };
const DENIED: PermissionOutcome = { isAllowed: false, allowedBy: "denied" };
const PATCH_DIFF = "@@ -1 +1 @@\n-a\n+b\n";

function buildBus(outcome: PermissionOutcome) {
  const { bus } = createTestBus();
  const requestPermission = vi
    .spyOn(bus, "requestPermission")
    .mockImplementation(async () => outcome);
  return { bus, requestPermission };
}

function changesOf(itemId: string) {
  if (itemId !== ITEM_ID) return [];
  return [{ path: CHANGED_PATH, kind: "update", diff: PATCH_DIFF }];
}

function buildHandler(
  current: TurnSettings,
  outcome = APPROVED,
  getChanges = changesOf,
) {
  const { bus, requestPermission } = buildBus(outcome);
  const decisions: ToolDecision[] = [];
  const handler = createCodexPermissionHandler({
    conversationId: CONVERSATION,
    permissionBus: bus,
    getSettings: () => current,
    getChanges,
    hostProjectRoot: PROJECT_ROOT,
    moduleRoots: [],
    getPendingMcpCalls: () => [],
    onToolDecision: (decision) => decisions.push(decision),
  });
  return { handler, requestPermission, decisions };
}

const COMMAND_REQUEST = {
  id: 0,
  method: CODEX_COMMAND_APPROVAL_METHOD,
  params: { itemId: ITEM_ID, command: COMMAND },
};

const FILE_CHANGE_REQUEST = {
  id: 1,
  method: CODEX_FILE_CHANGE_APPROVAL_METHOD,
  params: { itemId: ITEM_ID },
};

describe("patch paths", () => {
  it("lists a rename's destination among the patch's paths", async () => {
    const destination = `${PROJECT_ROOT}/antelope.config.ts`;
    const renamed = () => [
      {
        path: CHANGED_PATH,
        movePath: destination,
        kind: "update",
        diff: PATCH_DIFF,
      },
    ];
    const { handler, requestPermission } = buildHandler(
      settings({}),
      APPROVED,
      renamed,
    );
    await handler.handle(FILE_CHANGE_REQUEST);
    expect(requestPermission).toHaveBeenCalledWith({
      conversationId: CONVERSATION,
      toolName: "fileChange",
      args: {
        changes: [
          {
            path: CHANGED_PATH,
            kind: "update",
            diff: PATCH_DIFF,
            move_path: destination,
          },
        ],
      },
      item: {
        type: "file_change",
        changes: [
          {
            path: CHANGED_PATH,
            movePath: destination,
            edit: { type: "patch", kind: "update", diff: PATCH_DIFF },
          },
        ],
      },
      callId: ITEM_ID,
    });
  });

  it("declines a patch that writes or renames onto a secret file, without asking", async () => {
    const patches = [
      { path: `${PROJECT_ROOT}/.env`, kind: "update", diff: PATCH_DIFF },
      {
        path: CHANGED_PATH,
        movePath: `${PROJECT_ROOT}/.env.local`,
        kind: "update",
        diff: PATCH_DIFF,
      },
    ];
    const results = [];
    for (const patch of patches) {
      const { handler, requestPermission, decisions } = buildHandler(
        settings({}),
        { isAllowed: true, allowedBy: "rule" },
        () => [patch],
      );
      results.push({
        result: await handler.handle(FILE_CHANGE_REQUEST),
        asked: requestPermission.mock.calls.length,
        decisions: decisions.map((decision) => decision.allowedBy),
      });
    }
    expect(results).toEqual(
      patches.map(() => ({
        result: { decision: "decline" },
        asked: 0,
        decisions: ["blocked"],
      })),
    );
  });

  it("still asks about a patch to a committed template such as .env.example", async () => {
    const { handler, requestPermission } = buildHandler(
      settings({}),
      APPROVED,
      () => [
        {
          path: `${PROJECT_ROOT}/.env.example`,
          kind: "update",
          diff: PATCH_DIFF,
        },
      ],
    );
    expect(await handler.handle(FILE_CHANGE_REQUEST)).toEqual({
      decision: "accept",
    });
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });
});

describe("approval routing", () => {
  it("prompts for a command as a commandExecution request carrying the command (fails a prompt renamed to a Claude Bash)", async () => {
    const { handler, requestPermission } = buildHandler(settings({}));
    const result = await handler.handle(COMMAND_REQUEST);
    expect(result).toEqual({ decision: "accept" });
    expect(requestPermission).toHaveBeenCalledWith({
      conversationId: CONVERSATION,
      toolName: "commandExecution",
      args: { command: COMMAND },
      item: { type: "command", command: COMMAND },
      callId: ITEM_ID,
    });
  });

  it("prompts for a patch as a fileChange request carrying every change from the started item (fails a prompt renamed to a Claude Edit, or one that keeps only the first file)", async () => {
    const { handler, requestPermission } = buildHandler(settings({}));
    await handler.handle(FILE_CHANGE_REQUEST);
    expect(requestPermission).toHaveBeenCalledWith({
      conversationId: CONVERSATION,
      toolName: "fileChange",
      args: {
        changes: [{ path: CHANGED_PATH, kind: "update", diff: PATCH_DIFF }],
      },
      item: {
        type: "file_change",
        changes: [
          {
            path: CHANGED_PATH,
            edit: { type: "patch", kind: "update", diff: PATCH_DIFF },
          },
        ],
      },
      callId: ITEM_ID,
    });
  });

  it("declines when the user denies", async () => {
    const { handler } = buildHandler(settings({}), DENIED);
    expect(await handler.handle(COMMAND_REQUEST)).toEqual({
      decision: "decline",
    });
  });

  it("accepts a call a rule allowed", async () => {
    const { handler } = buildHandler(settings({}), {
      isAllowed: true,
      allowedBy: "rule",
    });
    expect(await handler.handle(COMMAND_REQUEST)).toEqual({
      decision: "accept",
    });
  });

  it("refuses an unknown server request, and says which one", async () => {
    const { handler } = buildHandler(settings({}));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(
        await handler.handle({ id: 9, method: UNKNOWN_METHOD, params: {} }),
      ).toEqual({ decision: "decline" });
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(UNKNOWN_METHOD),
      );
    } finally {
      warn.mockRestore();
    }
  });
});

describe("auto-decline modes", () => {
  it("declines in safe mode without ever prompting the user", async () => {
    const { handler, requestPermission } = buildHandler(
      settings({ generationMode: "safe" }),
    );
    expect(await handler.handle(COMMAND_REQUEST)).toEqual({
      decision: "decline",
    });
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("declines in plan mode", async () => {
    const { handler, requestPermission } = buildHandler(
      settings({ mode: "plan" }),
    );
    expect(await handler.handle(FILE_CHANGE_REQUEST)).toEqual({
      decision: "decline",
    });
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("reads the mode live, so a safe/vibe flip applies at once", async () => {
    const current = settings({ generationMode: "safe" });
    const { bus, requestPermission } = buildBus(APPROVED);
    const handler = createCodexPermissionHandler({
      conversationId: CONVERSATION,
      permissionBus: bus,
      getSettings: () => current,
      getChanges: changesOf,
      hostProjectRoot: PROJECT_ROOT,
      moduleRoots: [],
      getPendingMcpCalls: () => [],
    });
    await handler.handle(COMMAND_REQUEST);
    expect(requestPermission).not.toHaveBeenCalled();

    current.generationMode = "vibe";
    await handler.handle(COMMAND_REQUEST);
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });

  it("declines everything once the turn is cancelled", async () => {
    const { handler } = buildHandler(settings({}));
    handler.cancelPending();
    expect(await handler.handle(COMMAND_REQUEST)).toEqual({
      decision: "decline",
    });
  });
});

describe("consecutive denials", () => {
  it("counts refusals and resets on an approval", async () => {
    const current = settings({ generationMode: "safe" });
    const { handler } = buildHandler(current);
    await handler.handle(COMMAND_REQUEST);
    await handler.handle(COMMAND_REQUEST);
    expect(handler.consecutiveDenials()).toBe(2);

    current.generationMode = "vibe";
    await handler.handle(COMMAND_REQUEST);
    expect(handler.consecutiveDenials()).toBe(0);
  });

  it("records a mode refusal as blocked, by the item's id", async () => {
    const { handler, decisions } = buildHandler(
      settings({ generationMode: "safe" }),
    );
    await handler.handle(COMMAND_REQUEST);
    expect(decisions).toEqual([
      { callId: ITEM_ID, toolName: "commandExecution", allowedBy: "blocked" },
    ]);
  });
});

describe("developer instructions", () => {
  it("says nothing in vibe mode", () => {
    expect(buildDeveloperInstructions(settings({}))).toBeUndefined();
  });

  it("carries the refusal reason up front in safe mode", () => {
    expect(
      buildDeveloperInstructions(settings({ generationMode: "safe" })),
    ).toBe(SAFE_MODE_DENIED_MESSAGE);
  });
});
